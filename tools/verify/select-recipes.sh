#!/usr/bin/env sh
# Selects the recipes of the mechanical gate that a change can affect.
#
# Which component a path belongs to is read from the `changes` job of
# .github/workflows/ci.yml — the same filter CI uses to skip jobs. Reading it
# instead of copying it keeps one map: a path that starts a CI job starts the
# same recipes locally, and a path CI ignores is ignored here too.
#
# Usage:
#   select-recipes.sh [--full] [--deferred] [--paths F]
#
#   no --paths     changed paths come from git: everything that differs from
#                  the merge base with origin/develop, committed or not, plus
#                  untracked files
#   --paths F      changed paths are read from file F, one per line; the
#                  fixture test uses this form
#   --full         heavy groups are selected too, as CI selects them
#   --deferred     prints the heavy groups the change hits instead of recipes,
#                  on one line; they are the CI jobs a delivery waits for
#   --justfile-before F, --justfile-after F
#                  the justfile at the merge base and now; the fixture test
#                  passes them with --paths, without --paths they come from git
#
# `justfile` is in every CI filter, and CI still starts every job on it. Here
# it selects only the groups whose recipes the change can affect:
# tools/verify/justfile-recipes.py names them from the two versions of the
# file, so a comment or a test threshold does not turn the gate into the whole
# of `verify`. Without both versions, or when the parser does not run or fails,
# it selects every group.
#
# By default the selection is local: heavy groups — JVM and .NET builds that
# exhaust a laptop shared with other trees — are left to CI, and their names
# go to stderr as "уходит в CI". stdout carries recipes only: `verify-changed`
# passes it to just as is.
#
# VERIFY_SELECT_WORKFLOW overrides the workflow file; only the fixture test
# sets it.
#
# Prints the selected recipes on one line, in the order of `verify`. Cheap
# repository-wide checks are always selected.

set -eu

root=$(git rev-parse --show-toplevel)
workflow=${VERIFY_SELECT_WORKFLOW:-$root/.github/workflows/ci.yml}

# Recipes per CI filter, in the order of `verify`. A filter of ci.yml missing
# here fails the selection: a new CI job without local recipes is a decision,
# not a default. `contour` is not part of `verify` and is skipped on purpose.
always="check-agent-tools check-mcp check-commands check-published-pages check-document-numbers check-adr-applicability check-doc-links check-verify-selection check-agent-ready check-delivery-facts"
groups="contracts identity hub-bot community-site-api bot-console auction-seed rewind apphost meetups notifications auction achievements nats-tester gate-observer"
skipped_filters="contour"
# Groups that run only in CI unless --full. Each name is also the id of the
# CI job a delivery waits for, so a name without such a job fails the
# selection instead of leaving a delivery to wait for nothing.
heavy="apphost meetups notifications auction"

recipes_of() {
    case $1 in
        contracts) echo "contracts-build contracts-check contracts-codegen-buf" ;;
        identity) echo "identity-build identity-test identity-test-log-check identity-lint" ;;
        hub-bot) echo "hub-bot-typecheck hub-bot-lint hub-bot-test hub-bot-build" ;;
        community-site-api) echo "community-site-api-typecheck community-site-api-lint community-site-api-test" ;;
        bot-console) echo "bot-console-typecheck bot-console-lint bot-console-test" ;;
        auction-seed) echo "auction-seed-typecheck auction-seed-lint auction-seed-test" ;;
        rewind) echo "rewind-typecheck rewind-lint rewind-test" ;;
        apphost) echo "apphost-config-check apphost-build apphost-test apphost-chart-test" ;;
        meetups) echo "meetups-contracts-check meetups-build meetups-test meetups-format-check" ;;
        notifications) echo "notifications-contracts-check notifications-build notifications-test" ;;
        auction) echo "auction-verify" ;;
        achievements) echo "achievements-build achievements-test achievements-format-check achievements-images-check" ;;
        nats-tester) echo "nats-tester-check" ;;
        gate-observer) echo "gate-observer-check" ;;
    esac
}

scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
paths="$scratch/paths"
filters="$scratch/filters"

full=0
deferred_only=0
paths_from=""
justfile_before=""
justfile_after=""
while [ $# -gt 0 ]; do
    case $1 in
        --full) full=1 ;;
        --deferred) deferred_only=1 ;;
        --justfile-before | --justfile-after)
            [ -n "${2:-}" ] || { echo "select-recipes: $1 needs a file" >&2; exit 2; }
            if [ "$1" = --justfile-before ]; then justfile_before=$2; else justfile_after=$2; fi
            shift
            ;;
        --paths)
            [ -n "${2:-}" ] || { echo "select-recipes: --paths needs a file" >&2; exit 2; }
            paths_from=$2
            shift
            ;;
        *)
            echo "select-recipes: unknown argument $1" >&2
            exit 2
            ;;
    esac
    shift
done

if [ -n "$paths_from" ]; then
    cat "$paths_from" > "$paths"
else
    base=$(git merge-base HEAD origin/develop 2>/dev/null) || {
        echo "select-recipes: no merge base with origin/develop — run git fetch origin" >&2
        exit 1
    }
    # --no-renames lists the old path of a move too: a file moved out of a
    # component changes that component as much as one deleted from it.
    {
        git -c core.quotepath=off diff --name-only --no-renames "$base"
        git -c core.quotepath=off ls-files --others --exclude-standard
    } > "$paths"
    if git cat-file -e "$base:justfile" 2> /dev/null; then
        git show "$base:justfile" > "$scratch/justfile.before"
        justfile_before="$scratch/justfile.before"
        justfile_after="$root/justfile"
    fi
fi

# Recipes a justfile change can affect, or "*" for all of them. A justfile
# among the changed paths is then taken out of the path map, and its groups
# are added by these recipes below.
justfile_recipes="*"
if grep -qx 'justfile' "$paths"; then
    # The parser writes to a file and its own exit code is read: behind a
    # pipe a python3 that cannot run (the WindowsApps alias) would leave an
    # empty answer, and empty means "only comments changed".
    if [ -n "$justfile_before" ] && [ -n "$justfile_after" ] \
        && python3 "$root/tools/verify/justfile-recipes.py" "$justfile_before" "$justfile_after" > "$scratch/justfile.recipes" 2> /dev/null; then
        justfile_recipes=$(tr -d '\r' < "$scratch/justfile.recipes")
    else
        echo "select-recipes: justfile changed, its recipes are not named — every group is selected" >&2
    fi
    if [ "$justfile_recipes" != "*" ]; then
        grep -vx 'justfile' "$paths" > "$scratch/paths.rest" || true
        mv "$scratch/paths.rest" "$paths"
    fi
fi

[ -f "$workflow" ] || { echo "select-recipes: no workflow at $workflow" >&2; exit 1; }

# One "filter<TAB>glob" line per glob of the paths-filter block. The block
# ends at the first line indented less than its filter names.
awk '
    function indent(s) { match(s, /^ */); return RLENGTH }
    # A Windows checkout may carry CRLF; the map must not depend on it.
    { sub(/\r$/, "") }
    /filters: \|[ \t]*$/ { inblock = 1; key = -1; next }
    !inblock { next }
    /^[ \t]*$/ || /^[ \t]*#/ { next }
    {
        i = indent($0)
        if (key < 0) key = i
        if (i < key) exit
        line = substr($0, i + 1)
        if (i == key) { sub(/:[ \t]*$/, "", line); name = line; next }
        if (line ~ /^- /) {
            glob = substr(line, 3)
            gsub(/^["\047]|["\047]$/, "", glob)
            print name "\t" glob
        }
    }
' "$workflow" > "$filters"

[ -s "$filters" ] || { echo "select-recipes: no paths-filter block in $workflow" >&2; exit 1; }

for name in $(cut -f1 "$filters" | sort -u); do
    case " $groups $skipped_filters " in
        *" $name "*) ;;
        *)
            echo "select-recipes: CI filter '$name' has no recipes here — map it in tools/verify/select-recipes.sh or skip it there" >&2
            exit 1
            ;;
    esac
done
for group in $groups; do
    grep -q "^$group	" "$filters" || {
        echo "select-recipes: group '$group' has no CI filter in $workflow" >&2
        exit 1
    }
done
for group in $heavy; do
    case " $groups " in
        *" $group "*) ;;
        *) echo "select-recipes: heavy group '$group' is not a group here" >&2; exit 1 ;;
    esac
    tr -d '\r' < "$workflow" | grep -q "^  $group:[ 	]*\$" || {
        echo "select-recipes: heavy group '$group' has no CI job of that name in $workflow" >&2
        exit 1
    }
done

# Only the two glob forms ci.yml uses are understood: an exact path and a
# directory prefix ending in /**. Anything else fails instead of matching
# nothing, which would drop a component silently.
hit=$(awk -F '\t' '
    NR == FNR {
        if ($2 ~ /\/\*\*$/) { prefix[NR] = substr($2, 1, length($2) - 2) }
        else if ($2 ~ /[*?[]/) { print "unsupported glob " $2 > "/dev/stderr"; bad = 1; exit 1 }
        else { exact[NR] = $2 }
        filter[NR] = $1
        n = NR
        next
    }
    $0 == "" { next }
    {
        for (k = 1; k <= n; k++) {
            if ((k in prefix && index($0, prefix[k]) == 1) || (k in exact && $0 == exact[k])) {
                selected[filter[k]] = 1
            }
        }
    }
    END { if (bad) exit 1; for (f in selected) print f }
' "$filters" "$paths") || { echo "select-recipes: cannot read the filters of $workflow" >&2; exit 1; }

if [ "$justfile_recipes" != "*" ]; then
    for group in $groups; do
        for recipe in $(recipes_of "$group"); do
            case " $justfile_recipes " in
                *" $recipe "*) hit=$(printf '%s\n%s' "$hit" "$group"); break ;;
            esac
        done
    done
fi

out=$always
deferred=""
for group in $groups; do
    if printf '%s\n' "$hit" | grep -qx "$group"; then
        case " $heavy " in
            *" $group "*)
                if [ "$full" -eq 0 ]; then
                    deferred="${deferred:+$deferred }$group"
                    continue
                fi
                ;;
        esac
        out="$out $(recipes_of "$group")"
    fi
done

if [ "$deferred_only" -eq 1 ]; then
    [ -z "$deferred" ] || echo "$deferred"
    exit 0
fi
[ -z "$deferred" ] || echo "select-recipes: уходит в CI: $deferred" >&2
echo "$out"
