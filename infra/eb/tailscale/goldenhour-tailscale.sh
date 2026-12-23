#!/bin/bash
# GoldenHour's private door for administrators: joins this machine to Tailscale
# and passes https://gh.<tailnet>.ts.net to the server's private listener.
#
#   goldenhour-tailscale join    at every deploy and on every new machine
#   goldenhour-tailscale save    hourly: keep a renewed certificate
#
# GoldenHour sleeps when idle and wakes on a NEW machine. What makes it the
# same Tailscale server again (its identity and its web certificate) is kept in
# Parameter Store, under /goldenhour/tailscale/, encrypted, in Standard
# parameters only (no charge). The administrator's one-use key, join-key, is
# needed the first time only. Nothing here can stop ER desks or ambulances: it
# runs beside the server and a failure is only written to the journal.
set -uo pipefail
umask 077
PREFIX="${GH_TS_PREFIX:-/goldenhour/tailscale}"
DIR="${GH_TS_DIR:-/var/lib/tailscale}"
TS="${GH_TS_CLI:-tailscale}"
NAME=gh
TAG=tag:goldenhour
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT

say() { echo "goldenhour-tailscale: $*"; }
setting() { /opt/elasticbeanstalk/bin/get-config environment -k "$1" 2>/dev/null; }
export AWS_DEFAULT_REGION="${AWS_DEFAULT_REGION:-$(setting AWS_REGION)}"
PORT="${ADMIN_PRIVATE_PORT:-$(setting ADMIN_PRIVATE_PORT)}"

# 0 = found (value in $WORK/value), 1 = no such parameter, 2 = could not ask.
fetch() {
  local i
  for i in 1 2 3 4 5; do
    aws ssm get-parameter --name "$PREFIX/$1" --with-decryption --query Parameter.Value --output text >"$WORK/value" 2>"$WORK/err" && return 0
    grep -q ParameterNotFound "$WORK/err" && return 1
    sleep "${GH_TS_RETRY:-5}"
  done
  say "cannot read $PREFIX/$1: $(tail -c 300 "$WORK/err")"; return 2
}
restore() { # parameter, file
  fetch "$1"; local r=$?
  [ $r = 0 ] || return $r
  mkdir -p "$(dirname "$2")"
  base64 -d <"$WORK/value" | gunzip >"$WORK/file" && [ -s "$WORK/file" ] && mv "$WORK/file" "$2" || { say "$1 is damaged"; return 2; }
}
keep() { # parameter, file
  [ -s "$2" ] || return 0
  local seen="$DIR/.kept-$1" sum; sum="$(sha256sum <"$2")"
  [ "$(cat "$seen" 2>/dev/null)" = "$sum" ] && return 0
  gzip -n9 <"$2" | base64 -w0 >"$WORK/keep"
  # Over 4 KB a parameter would need the Advanced tier, which costs money.
  if [ "$(stat -c %s "$WORK/keep")" -gt 4096 ]; then say "$1 is over 4 KB; not kept"; return 1; fi
  aws ssm put-parameter --name "$PREFIX/$1" --type SecureString --tier Standard --overwrite --value "file://$WORK/keep" >/dev/null && echo "$sum" >"$seen" && say "kept $1"
}
state() { $TS status --json 2>/dev/null | sed -n 's/^  *"BackendState": *"\([^"]*\)".*/\1/p' | head -1; }
domain() { $TS status --json 2>/dev/null | sed -n '/"CertDomains": *\[/{n;s/^ *"\([^"]*\)".*/\1/p;q}'; }
wait_for() { local i; for i in $(seq 1 "${2:-30}"); do [[ "$(state)" =~ ^($1)$ ]] && return 0; sleep 1; done; return 1; }

keep_all() {
  # Only a working identity is kept: never write an empty one over a good one.
  [ "$(state)" = Running ] || { say "not connected; nothing kept"; return 1; }
  keep state "$DIR/tailscaled.state"
  local d; d="$(domain)"
  if [ -n "$d" ]; then
    if (cd "$WORK" && $TS cert --cert-file cert.pem --key-file key.pem "$d" >cert.log 2>&1); then
      keep certificate "$DIR/certs/$d.crt"; keep certificate-key "$DIR/certs/$d.key"; keep certificate-account "$DIR/certs/acme-account.key.pem"
    else say "no certificate yet: $(tail -c 300 "$WORK/cert.log")"; fi
  else say "HTTPS certificates are off in Tailscale (DNS page): the private address has no certificate"; fi
}

install_tailscale() {
  command -v "$TS" >/dev/null && return 0
  local i
  for i in 1 2 3 4 5; do
    curl -fsS -o /etc/yum.repos.d/tailscale.repo https://pkgs.tailscale.com/stable/amazon-linux/2023/tailscale.repo && dnf install -y -q tailscale && return 0
    sleep 20
  done
  say "could not install Tailscale"; return 1
}

join() {
  [ -n "$PORT" ] || { say "ADMIN_PRIVATE_PORT is not set; nothing to do"; return 0; }
  if [ "$(state)" != Running ]; then
    fetch state; local known=$?
    [ $known = 2 ] && return 1
    if [ $known = 1 ]; then fetch join-key || { say "no $PREFIX/join-key yet; not joining"; return 0; }; fi
    install_tailscale || return 1
    systemctl stop tailscaled 2>/dev/null
    # The saved identity must open on the next machine: not tied to this one.
    [ -f /etc/default/tailscaled ] && sed -i 's/^FLAGS=.*/FLAGS="--encrypt-state=false --hardware-attestation=false"/' /etc/default/tailscaled
    if [ $known = 0 ]; then
      restore state "$DIR/tailscaled.state" || return 1
      # The file name of the certificate is the server's own private name.
      if restore certificate "$WORK/crt"; then
        local d; d="$(openssl x509 -in "$WORK/crt" -noout -ext subjectAltName | sed -n 's/.*DNS:\([^, ]*\).*/\1/p')"
        [ -n "$d" ] && mkdir -p "$DIR/certs" && mv "$WORK/crt" "$DIR/certs/$d.crt" && restore certificate-key "$DIR/certs/$d.key"
        restore certificate-account "$DIR/certs/acme-account.key.pem"
      fi
    fi
    systemctl enable --now tailscaled || return 1
    wait_for 'Running|NeedsLogin|NeedsMachineAuth' 40
    if [ "$(state)" != Running ]; then
      fetch join-key || { say "Tailscale no longer accepts this server: make a new one-use key and save it as $PREFIX/join-key"; return 1; }
      tr -d '[:space:]' <"$WORK/value" >"$WORK/key"
      # This server only answers; it takes no routes or DNS from Tailscale.
      # Always asked for with the tag, never again without: refused, the one-use
      # key stays unused and still works once the access rule is saved.
      local up=(up --reset --auth-key="file:$WORK/key" --hostname="$NAME" --accept-dns=false --accept-routes=false --timeout=60s --advertise-tags="${GH_TS_ASK-$TAG}" ${GH_TS_UP:-})
      if ! $TS "${up[@]}" 2>"$WORK/up.log"; then
        say "$(tail -c 300 "$WORK/up.log")"
        grep -q "not permitted" "$WORK/up.log" && say "save the access rule (guide, step B) and use a key with the tag $TAG"
        return 1
      fi
      wait_for Running 30 || return 1
      # Without the tag it would be a person's computer: other access rules, and
      # an identity that expires.
      $TS status --json --peers=false | grep -q "\"$TAG\"" || { say "the key has no tag $TAG; leaving again"; $TS logout; return 1; }
    fi
  fi
  $TS serve --bg --https=443 "http://127.0.0.1:$PORT" >/dev/null || say "Tailscale Serve is not on yet"
  say "connected as $(domain)"
  keep_all
}

case "${1:-}" in join) join ;; save) keep_all ;; *) echo "usage: $0 join|save" >&2; exit 2 ;; esac
