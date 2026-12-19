#!/usr/bin/env bash
# Rebuilds the patch queue on an upstream ref and proposes it as sync/<ref>.
#
# usage: .github/illenium/sync.sh <upstream tag or branch> [--push]
#
# Needs the remotes `origin` (iLLeniumRP/ox_core) and `upstream` (overextended/ox_core).
# 1. Each topic branch from .github/illenium/patches (read from origin/illenium/meta) is rebased onto the
#    target as rebased/<ref>/<branch>. A patch that rebases to nothing is already upstream: a drop candidate.
#    A patch that conflicts is reported and left out.
# 2. sync/<ref> = target + the rebased patches merged in queue order + illenium/meta, plus an "ours" merge of
#    origin/illenium/main so the rebuilt tree can be merged into illenium/main by pull request.
# 3. The build runs on sync/<ref>. The result is written to sync-report.md (or $REPORT).
# With --push, rebased/<ref>/* and sync/<ref> are force-pushed to origin.
# Exits 0 without a report when illenium/main already contains the target.
set -uo pipefail

target=${1:?usage: sync.sh <upstream tag or branch> [--push]}
push=${2:-}
name=${target//\//-}
sync="sync/$name"
report=${REPORT:-sync-report.md}
bun=${BUN:-bun}

git fetch --quiet upstream --tags
git fetch --quiet origin --prune

if git rev-parse --verify --quiet "refs/tags/$target^{commit}" >/dev/null; then
  base="refs/tags/$target"
else
  base="refs/remotes/upstream/$target"
fi

base_sha=$(git rev-parse --verify --quiet "$base^{commit}") || {
  echo "unknown upstream ref: $target" >&2
  exit 1
}

if git merge-base --is-ancestor "$base_sha" origin/illenium/main; then
  echo "illenium/main already contains $target ($base_sha)"
  exit 0
fi

mapfile -t queue < <(git show origin/illenium/meta:.github/illenium/patches | grep -v -e '^#' -e '^[[:space:]]*$')

wt=$(mktemp -d)
# Git for Windows needs a native path for the worktree.
command -v cygpath >/dev/null && wt=$(cygpath -m "$wt")
git worktree add --quiet --detach "$wt" "$base_sha"
trap 'git worktree remove --force "$wt"' EXIT

declare -A result
rebased=()

for branch in "${queue[@]}"; do
  ref="rebased/$name/$branch"
  topic="origin/$branch"
  onto=$(git merge-base "$topic" "$base_sha")

  git -C "$wt" checkout --quiet -B "$ref" "$topic"

  if git -C "$wt" rebase --quiet --onto "$base_sha" "$onto" >/dev/null 2>&1; then
    if [ "$(git rev-list --count "$base_sha..$ref")" = 0 ]; then
      result[$branch]="already upstream: **drop candidate**"
    else
      result[$branch]="rebased cleanly"
      rebased+=("$branch")
    fi
  else
    files=$(git -C "$wt" diff --name-only --diff-filter=U | sed 's/.*/`&`/' | paste -sd, -)
    git -C "$wt" rebase --abort
    result[$branch]="**rebase conflict** in $files"
  fi
done

git -C "$wt" checkout --quiet -B "$sync" "$base_sha"

for branch in "${rebased[@]}"; do
  ref="rebased/$name/$branch"
  subject=$(git log -1 --format=%s "$ref")

  if ! git -C "$wt" merge --quiet --no-ff -m "patch: $branch ($subject)" "$ref" >/dev/null 2>&1; then
    files=$(git -C "$wt" diff --name-only --diff-filter=U | sed 's/.*/`&`/' | paste -sd, -)
    git -C "$wt" merge --abort
    result[$branch]="rebased, but **conflicts with an earlier patch** in $files"
  fi
done

git -C "$wt" merge --quiet --no-ff -m "meta: illenium/meta" origin/illenium/meta >/dev/null &&
  git -C "$wt" merge --quiet -s ours -m "Rebuild illenium/main on upstream $target" origin/illenium/main >/dev/null || {
  echo "failed to merge illenium/meta or illenium/main into $sync" >&2
  exit 1
}

if (cd "$wt" && "$bun" install --frozen-lockfile && "$bun" run build) >"$wt.build.log" 2>&1; then
  build="passed"
else
  build="**failed**: \`$(grep -m1 -i error "$wt.build.log" || tail -n1 "$wt.build.log")\`"
fi

{
  echo "Rebuilds \`illenium/main\` on upstream \`$target\` (\`${base_sha:0:7}\`)."
  echo
  echo "| Patch | Result |"
  echo "| --- | --- |"
  for branch in "${queue[@]}"; do echo "| \`$branch\` | ${result[$branch]} |"; done
  echo
  echo "Build (\`bun run build\`): $build"
  echo
  echo "**Merging this pull request** replaces the tree of \`illenium/main\` with the rebuilt queue. The"
  echo "promote job then force-updates each topic branch from \`rebased/$name/<branch>\`."
  echo
  echo "- Drop candidate: remove it from \`.github/illenium/patches\` and \`PATCHES.md\` on \`illenium/meta\`."
  echo "- Conflict: rebase the branch onto \`$target\` locally, push it, and re-run the Upstream sync workflow."
  echo "- Release: tag the merged \`illenium/main\` as \`v<upstream version>-illenium.<n>\`."
} >"$report"

cat "$report"

if [ "$push" = "--push" ]; then
  for branch in "${rebased[@]}"; do
    git push --quiet --force origin "rebased/$name/$branch:refs/heads/rebased/$name/$branch"
  done

  git push --quiet --force origin "$sync:refs/heads/$sync"
fi
