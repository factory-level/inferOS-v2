# Thin wrappers. The checks are listed in inferOS/tooling/verify/stages.ts.
# Make turns every failure into exit 2; run the pnpm scripts to see the real code.
.PHONY: check check-fast

check:
	@pnpm --silent inferos:check

check-fast:
	@pnpm --silent inferos:check:fast
