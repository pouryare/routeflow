#!/usr/bin/env bash
# Sourced by the production smoke and Skeletons runners.
prepare_ci_demo() {
  local work=$1 database=$2
  shift 2
  local mode=serial start=$SECONDS seed_pid seed_status=0 build_status=0
  if [[ "${ROUTEFLOW_OVERLAP_DEMO:-false}" == true ]]; then
    mode=overlap
    timed_demo_stage seed "$work/seed.log" npm run seed:demo -- --scale=smoke --db="$database" --force "$@" &
    seed_pid=$!
    timed_demo_stage build "$work/build.log" npm run build || build_status=$?
    wait "$seed_pid" || seed_status=$?
  else
    timed_demo_stage seed "$work/seed.log" npm run seed:demo -- --scale=smoke --db="$database" --force "$@" || return
    timed_demo_stage build "$work/build.log" npm run build || return
  fi

  echo "Demo setup ($mode): $((SECONDS - start)) seconds" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
  (( seed_status == 0 && build_status == 0 ))
}

timed_demo_stage() {
  local stage=$1 log=$2 start=$SECONDS status=0
  shift 2
  # Only the CI seed uses the socket. Next.js and the page timings still run over TCP.
  if [[ "$stage" == seed && -n "${ROUTEFLOW_CI_PG_SOCKET:-}" ]]; then
    local -x DATABASE_URL="${DATABASE_URL}?host=$ROUTEFLOW_CI_PG_SOCKET"
  fi
  "$@" > "$log" 2>&1 || status=$?
  echo "Demo $stage: $((SECONDS - start)) seconds" | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
  if (( status != 0 )); then tail -40 "$log" >&2; fi
  return "$status"
}
