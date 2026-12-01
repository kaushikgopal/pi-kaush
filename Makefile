ROOT := $(abspath $(dir $(lastword $(MAKEFILE_LIST))))

.PHONY: bench-pi check publish

# Run the full repository check (format, typecheck, test, package check).
check: ## run full repository check (format, typecheck, test, package check)
	npm run check

# Benchmark Pi startup in the current directory and home.
bench-pi: ## benchmark Pi startup in the current directory and home
	@bun run "$(ROOT)/benchmarks/startup-benchmark.ts"

# Publish a package to npm via GitHub Actions OIDC.
#
#   make publish PACKAGE=firefox-agent-core   # core first
#   make publish PACKAGE=pi-firefox           # after a compatible core is on npm
#   make publish PACKAGE=pi-btw               # patch bump
#   make publish PACKAGE=pi-agent-mode        # patch bump
#   make publish PACKAGE=pi-better-read-edit  # patch bump
#   make publish PACKAGE=pi-inline-identifier # patch bump
#   make publish PACKAGE=pi-response-style    # patch bump
#   make publish PACKAGE=pi-btw VERSION=0.2.0 # explicit version
#
# Bumps the version, runs checks, commits, pushes to main, and creates a
# GitHub Release whose tag triggers the OIDC publish workflow. The package
# must already exist on npm with a trusted publisher configured.
publish: ## publish a package to npm via GitHub Actions OIDC (PACKAGE=<name> [VERSION=<ver>])
	@./scripts/publish.sh "$(PACKAGE)" "$(VERSION)"

-include $(or $(XDG_CONFIG_HOME),$(HOME)/.config)/helpers.mk
