#!/usr/bin/env bash
# Rebuilds the patch queue on an upstream ref (default: upstream main) and proposes it as sync/<ref>.
#
# usage: .github/illenium/sync.sh [upstream branch or tag] [--push]
#
# Needs the remotes `origin` (iLLeniumRP/ox_core) and `upstream` (overextended/ox_core).
# 1. Each topic branch from .github/illenium/patches (read from origin/illenium/meta) is rebased onto the
#    target as rebased/<ref>/<branch>. A patch that conflicts is reported and left out. A patch that rebases to
#    nothing is already in the target; its branch is kept as it is until a release contains it.
# 2. Drop candidates: patches whose commits are all in the newest upstream release tag (git cherry).
# 3. illenium/meta gets a commit recording the new base in PATCHES.md (rebased/<ref>/illenium/meta).
# 4. sync/<ref> = target + the rebased patches merged in queue order + illenium/meta, plus an "ours" merge of
#    origin/illenium/main so the rebuilt tree can be merged into illenium/main by pull request.
# 5. The build runs on sync/<ref>. The result is written to sync-report.md (or $REPORT).
# With --push, rebased/<ref>/* and sync/<ref> are force-pushed to origin.
# Exits 0 without a report when illenium/main already contains the target.
set -uo pipefail

target=main
push=
for arg in "$@"; do
  if [ "$arg" = --push ]; then push=1; else target=$arg; fi
done

name=${target//\//-}
sync="sync/$name"
report=${REPORT:-sync-report.md}
bun=${BUN:-bun}

git fetch --quiet upstream --tags
git fetch --quiet origin --tags --prune

if git rev-parse --verify --quiet "refs/remotes/upstream/$target^{commit}" >/dev/null; then
  base="refs/remotes/upstream/$target"
else
  base="refs/tags/$target"
fi

base_sha=$(git rev-parse --verify --quiet "$base^{commit}") || {
  echo "unknown upstream ref: $target" >&2
  exit 1
}
short=$(git rev-parse --short=7 "$base_sha")

if git merge-base --is-ancestor "$base_sha" origin/illenium/main; then
  echo "illenium/main already contains upstream $target ($short)"
  exit 0
fi

release=$(git tag --list 'v[0-9]*' --sort=-v:refname | grep -v -- '-illenium' | head -n1)
version=$(git show "$base_sha:package.json" | sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p')
last=$(git tag --list "v$version-illenium.*" | sed -E "s/^v$version-illenium\.([0-9]+).*/\1/" | sort -n | tail -n1)
next_tag="v$version-illenium.$((${last:-0} + 1)).g$short"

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

  if [ -n "$release" ] && ! git cherry "refs/tags/$release" "$topic" "$onto" | grep -q '^+'; then
    drop=" Every commit is in upstream \`$release\`: **drop candidate**."
  else
    drop=""
  fi

  git -C "$wt" checkout --quiet -B "$ref" "$topic"

  if git -C "$wt" rebase --quiet --onto "$base_sha" "$onto" >/dev/null 2>&1; then
    if [ "$(git rev-list --count "$base_sha..$ref")" = 0 ]; then
      result[$branch]="already in upstream \`$target\`, so nothing to merge; branch left unchanged.$drop"
    else
      result[$branch]="rebased cleanly.$drop"
      rebased+=("$branch")
    fi
  else
    files=$(git -C "$wt" diff --name-only --diff-filter=U | sed 's/.*/`&`/' | paste -sd, -)
    git -C "$wt" rebase --abort
    result[$branch]="**rebase conflict** in $files.$drop"
  fi
done

# Record the new base in PATCHES.md on top of illenium/meta.
meta="rebased/$name/illenium/meta"
git -C "$wt" checkout --quiet -B "$meta" origin/illenium/meta
sed -i "s|^- Upstream base: .*|- Upstream base: overextended/ox_core \`$target\` at \`$short\` (package version $version)|" "$wt/PATCHES.md"
git -C "$wt" commit --quiet -am "chore: record upstream base $target $short" || true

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

git -C "$wt" merge --quiet --no-ff -m "meta: illenium/meta" "$meta" >/dev/null &&
  git -C "$wt" merge --quiet -s ours -m "Rebuild illenium/main on upstream $target $short" origin/illenium/main >/dev/null || {
  echo "failed to merge illenium/meta or illenium/main into $sync" >&2
  exit 1
}

if (cd "$wt" && "$bun" install --frozen-lockfile && "$bun" run build) >"$wt.build.log" 2>&1; then
  build="passed"
else
  build="**failed**: \`$(grep -m1 -i error "$wt.build.log" || tail -n1 "$wt.build.log")\`"
fi

{
  echo "Rebuilds \`illenium/main\` on upstream \`$target\` at \`$short\` (package version $version). Newest upstream release: \`${release:-none}\`."
  echo
  echo "| Patch | Result |"
  echo "| --- | --- |"
  for branch in "${queue[@]}"; do echo "| \`$branch\` | ${result[$branch]} |"; done
  echo
  echo "Build (\`bun run build\`): $build"
  echo
  echo "**Merge with a merge commit** (not squash or rebase). The merge replaces the tree of \`illenium/main\` with"
  echo "the rebuilt queue. The promote job then moves each rebased topic branch and \`illenium/meta\` to"
  echo "\`rebased/$name/<branch>\`."
  echo
  echo "- Drop candidate: remove the branch from \`.github/illenium/patches\` and \`PATCHES.md\` on \`illenium/meta\`."
  echo "- Conflict: rebase the branch onto upstream \`$target\` locally, push it, and re-run the Upstream sync workflow."
  echo "- Release: tag the merged \`illenium/main\` as \`$next_tag\`."
} >"$report"

cat "$report"

if [ -n "$push" ]; then
  for ref in "$meta" "${rebased[@]/#/rebased/$name/}"; do
    git push --quiet --force origin "$ref:refs/heads/$ref"
  done

  git push --quiet --force origin "$sync:refs/heads/$sync"
fi
