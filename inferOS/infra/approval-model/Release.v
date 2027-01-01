(* The caller authenticates the evidence and atomically claims the operation. *)
Section Decision.
  Variable Scope : Type.
  Variables requested reviewed current : Scope.
  Variables human active approved present passed unused : Prop.

  Definition Grant : Prop :=
    human /\ active /\ approved /\ requested = reviewed /\
    reviewed = current /\ present /\ passed /\ unused.

  Theorem release_is_current :
    Grant -> human /\ active /\ requested = current /\ present /\ passed.
  Proof.
    intros (Hhuman & Hactive & _ & Hrequest & Hcurrent & Hpresent & Hpass & _).
    split. exact Hhuman.
    split. exact Hactive.
    split. exact (eq_trans Hrequest Hcurrent).
    split. exact Hpresent.
    exact Hpass.
  Qed.
End Decision.

Example stale_grant_when_recheck_removed :
  exists requested reviewed current : nat,
    requested = reviewed /\ reviewed <> current.
Proof.
  exists 1, 1, 2. split. reflexivity. discriminate.
Qed.
Print Assumptions release_is_current.
