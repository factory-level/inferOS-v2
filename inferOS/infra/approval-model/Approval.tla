------------------------------ MODULE Approval ------------------------------
(***************************************************************************)
(* The approval workflow for writing draft D-17, apart from its TypeScript *)
(* implementation. model.ts says the same for the explorer that runs in    *)
(* the tests. Keep the two in step. Assumptions and bounds are in          *)
(* docs/approval-model.md.                                                 *)
(*                                                                         *)
(* A line that ends in "@condition <name>" is one condition of the design. *)
(* Deleting every line with one name from a copy must break a property.    *)
(***************************************************************************)
EXTENDS Naturals

CONSTANTS Workers, MaxCrashes

Revisions == {1, 2}
Operations == {"op-42", "op-43"}
OperationFor == [r \in Revisions |-> IF r = 1 THEN "op-42" ELSE "op-43"]

VARIABLES
  revision,    \* what the draft holds now
  check,       \* the required check on that content
  authority,   \* whether the person may decide
  cancelled,
  approved,    \* contents the person approved for this action
  rejected,    \* contents the person rejected
  stray,       \* one approval that must not count
  operations,  \* the claim on each operation
  writes,      \* how often each operation wrote each content
  workers,
  crashes

vars == <<revision, check, authority, cancelled, approved, rejected, stray,
          operations, writes, workers, crashes>>
people == <<revision, check, authority, cancelled, approved, rejected, stray>>

Results == {"none", "saved", "replayed", "conflict", "denied", "cancelled",
            "stale", "rejected", "blocked"}

TypeOK ==
  /\ revision \in Revisions
  /\ check \in {"missing", "passed", "failed"}
  /\ authority \in {"active", "revoked"}
  /\ cancelled \in BOOLEAN
  /\ approved \subseteq Revisions
  /\ rejected \subseteq Revisions
  /\ stray \in [from : {"none", "agent", "other-action"}, revision : Revisions]
  /\ operations \in [Operations -> {"unused", "claimed", "completed"}]
  /\ writes \in [Operations -> [Revisions -> Nat]]
  /\ workers \in [Workers ->
       [at : {"new", "asked", "granted", "claimed", "written", "crashed", "done"},
        operation : Operations, revision : Revisions, result : Results]]
  /\ crashes \in 0..MaxCrashes

Init ==
  /\ revision = 1
  /\ check = "missing"
  /\ authority = "active"
  /\ cancelled = FALSE
  /\ approved = {}
  /\ rejected = {}
  /\ stray = [from |-> "none", revision |-> 1]
  /\ operations = [o \in Operations |-> "unused"]
  /\ writes = [o \in Operations |-> [r \in Revisions |-> 0]]
  /\ workers = [w \in Workers |->
       [at |-> "new", operation |-> "op-42", revision |-> 1, result |-> "none"]]
  /\ crashes = 0

-----------------------------------------------------------------------------
(* The person, the agent, the check and the author *)

Approve ==
  /\ authority = "active"
  /\ revision \notin approved
  /\ approved' = approved \cup {revision}
  /\ UNCHANGED <<revision, check, authority, cancelled, rejected, stray,
                 operations, writes, workers, crashes>>

Reject ==
  /\ authority = "active"
  /\ revision \notin rejected
  /\ rejected' = rejected \cup {revision}
  /\ UNCHANGED <<revision, check, authority, cancelled, approved, stray,
                 operations, writes, workers, crashes>>

Revoke ==
  /\ authority = "active"
  /\ authority' = "revoked"
  /\ UNCHANGED <<revision, check, cancelled, approved, rejected, stray,
                 operations, writes, workers, crashes>>

ApproveAstray ==
  /\ stray.from = "none"
  /\ \E from \in {"agent", "other-action"} :
       stray' = [from |-> from, revision |-> revision]
  /\ UNCHANGED <<revision, check, authority, cancelled, approved, rejected,
                 operations, writes, workers, crashes>>

ReportCheck ==
  /\ \/ check = "missing" /\ check' \in {"passed", "failed"}
     \/ check = "passed" /\ check' = "failed"
  /\ UNCHANGED <<revision, authority, cancelled, approved, rejected, stray,
                 operations, writes, workers, crashes>>

ChangeDraft ==
  /\ revision = 1
  /\ revision' = 2
  /\ check' = "missing"
  /\ UNCHANGED <<authority, cancelled, approved, rejected, stray,
                 operations, writes, workers, crashes>>

Cancel ==
  /\ ~cancelled
  /\ cancelled' = TRUE
  /\ UNCHANGED <<revision, check, authority, approved, rejected, stray,
                 operations, writes, workers, crashes>>

-----------------------------------------------------------------------------
(* The decision *)

Approvals ==
  {[from |-> "person", revision |-> r] : r \in approved}
    \cup (IF stray.from = "none" THEN {} ELSE {stray})

MayRelease(w) ==
  LET o == workers[w].operation
      r == workers[w].revision
  IN /\ \E a \in Approvals :
          /\ a.revision = r                 \* @condition approved-content
          /\ a.from # "agent"               \* @condition human
          /\ a.from # "other-action"        \* @condition action
     /\ r = revision                        \* @condition current-content
     /\ r \notin rejected                   \* @condition not-rejected
     /\ authority = "active"                \* @condition authority
     /\ check = "passed"                    \* @condition checks
     /\ ~cancelled                          \* @condition not-cancelled
     /\ operations[o] = "unused"            \* @condition unused
     /\ o = OperationFor[r]                 \* @condition identity

-----------------------------------------------------------------------------
(* The workers *)

Move(w, at) == workers' = [workers EXCEPT ![w].at = at]
Finish(w, result) ==
  workers' = [workers EXCEPT ![w].at = "done", ![w].result = result]

Ask(w) ==
  /\ workers[w].at = "new"
  /\ \E request \in {<<"op-42", 1>>, <<"op-43", 2>>, <<"op-42", 2>>} :
       /\ request[2] <= revision
       /\ workers' = [workers EXCEPT ![w] =
            [at |-> "asked", operation |-> request[1],
             revision |-> request[2], result |-> "none"]]
  /\ UNCHANGED <<people, operations, writes, crashes>>

Release(w) ==
  /\ workers[w].at = "asked"
  /\ MayRelease(w)
  /\ Move(w, "granted")
  /\ UNCHANGED <<people, operations, writes, crashes>>

(* A retry of a finished operation gets its result again, and writes nothing. *)
Replay(w) ==
  LET o == workers[w].operation
      r == workers[w].revision
  IN /\ workers[w].at = "asked"
     /\ ~MayRelease(w)
     /\ o = OperationFor[r]
     /\ operations[o] = "completed"
     /\ authority = "active"                \* @condition replay-authority
     /\ Finish(w, "replayed")
     /\ UNCHANGED <<people, operations, writes, crashes>>

Refuse(w) ==
  LET o == workers[w].operation
      r == workers[w].revision
      mine == o = OperationFor[r]
      open == mine /\ authority = "active" /\ operations[o] = "unused"
  IN /\ workers[w].at = "asked"
     /\ ~MayRelease(w)
     /\ \/ ~mine /\ Finish(w, "conflict")
        \/ mine /\ authority = "revoked" /\ Finish(w, "denied")
        \/ open /\ cancelled /\ Finish(w, "cancelled")
        \/ open /\ ~cancelled /\ r # revision /\ Finish(w, "stale")
        \/ open /\ ~cancelled /\ r = revision /\ r \in rejected
             /\ Finish(w, "rejected")
        \/ open /\ ~cancelled /\ r = revision /\ r \notin rejected
             /\ check = "failed" /\ Finish(w, "blocked")
     /\ UNCHANGED <<people, operations, writes, crashes>>

(* Deciding again and claiming are one step. *)
Claim(w) ==
  LET o == workers[w].operation
  IN /\ workers[w].at = "granted"
     /\ MayRelease(w)                       \* @condition recheck
     /\ operations[o] = "unused"            \* @condition unused
     /\ operations' = [operations EXCEPT ![o] = "claimed"]
     /\ Move(w, "claimed")
     /\ UNCHANGED <<people, writes, crashes>>

AskAgain(w) ==
  /\ workers[w].at = "granted"
  /\ ~MayRelease(w)
  /\ Move(w, "asked")
  /\ UNCHANGED <<people, operations, writes, crashes>>

Write(w) ==
  LET o == workers[w].operation
      r == workers[w].revision
  IN /\ workers[w].at = "claimed"
     /\ writes' = [writes EXCEPT ![o][r] = @ + 1]
     /\ Move(w, "written")
     /\ UNCHANGED <<people, operations, crashes>>

Record(w) ==
  /\ workers[w].at = "written"
  /\ operations' = [operations EXCEPT ![workers[w].operation] = "completed"]
  /\ Finish(w, "saved")
  /\ UNCHANGED <<people, writes, crashes>>

Crash(w) ==
  /\ workers[w].at \in {"claimed", "written"}
  /\ crashes < MaxCrashes
  /\ crashes' = crashes + 1
  /\ Move(w, "crashed")
  /\ UNCHANGED <<people, operations, writes>>

Resume(w) ==
  /\ workers[w].at = "crashed"
  /\ Move(w, "asked")
  /\ UNCHANGED <<people, operations, writes, crashes>>

(* Settles a claim with no recorded end by looking at what was written. *)
Reconcile(o) ==
  /\ operations[o] = "claimed"
  /\ ~\E w \in Workers : workers[w].operation = o /\ workers[w].at \in {"claimed", "written"} \* @condition claimant-gone
  /\ operations' = [operations EXCEPT ![o] =
       IF \E r \in Revisions : writes[o][r] > 0 THEN "completed" ELSE "unused"]
  /\ UNCHANGED <<people, writes, workers, crashes>>

-----------------------------------------------------------------------------
WorkerStep(w) ==
  \/ Ask(w) \/ Release(w) \/ Replay(w) \/ Refuse(w) \/ Claim(w)
  \/ AskAgain(w) \/ Write(w) \/ Record(w) \/ Resume(w)

Response ==
  \/ revision \notin approved \cup rejected /\ (Approve \/ Reject)
  \/ check = "missing" /\ ReportCheck

Event ==
  \/ Approve \/ Reject \/ Revoke \/ ApproveAstray \/ ReportCheck
  \/ ChangeDraft \/ Cancel
  \/ \E w \in Workers : Crash(w)

MustHappen ==
  \/ \E w \in Workers : WorkerStep(w)
  \/ \E o \in Operations : Reconcile(o)
  \/ Response

Next == MustHappen \/ Event

Spec == Init /\ [][Next]_vars

(* Assumes that something which must happen does happen if it stays possible: *)
(* the person and the check answer, workers run, and a crash is cleaned up.  *)
FairSpec == Spec /\ WF_vars(MustHappen)

-----------------------------------------------------------------------------
(* What must hold, written without MayRelease *)

Claims(w) == workers[w].at # "claimed" /\ workers'[w].at = "claimed"

RevocationHolds ==
  [][\A w \in Workers : Claims(w) => authority = "active"]_vars
RejectionHolds ==
  [][\A w \in Workers : Claims(w) => workers[w].revision \notin rejected]_vars
CancellationHolds ==
  [][\A w \in Workers : Claims(w) => ~cancelled]_vars
OnlyAFreshApproval ==
  [][\A w \in Workers : Claims(w) =>
       /\ workers[w].revision \in approved
       /\ workers[w].revision = revision]_vars
ChecksBlock ==
  [][\A w \in Workers : Claims(w) => check = "passed"]_vars
ReplayNeedsAuthority ==
  [][\A w \in Workers :
       workers[w].result # "replayed" /\ workers'[w].result = "replayed"
         => authority = "active"]_vars

OneWritePerOperation ==
  \A o \in Operations : writes[o][1] + writes[o][2] <= 1
OneWritePerDecision ==
  \A r \in Revisions : writes["op-42"][r] + writes["op-43"][r] <= 1
ChangedContentConflicts ==
  \A o \in Operations, r \in Revisions : writes[o][r] > 0 => o = OperationFor[r]

Settled ==
  /\ \A w \in Workers : workers[w].at = "done"
  /\ \A o \in Operations : operations[o] # "claimed"
Progress == <>Settled
=============================================================================
