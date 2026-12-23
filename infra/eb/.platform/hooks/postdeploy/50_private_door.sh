#!/bin/bash
# After every deploy and on every new machine: join Tailscale (see
# tailscale/goldenhour-tailscale.sh). In the background, and never a reason for
# a deployment to fail: ER desks and ambulances do not use it.
here="$(cd "$(dirname "$0")/../../.." && pwd)"
[ -f "$here/tailscale/goldenhour-tailscale.sh" ] || here=/var/app/current
install -m 755 "$here/tailscale/goldenhour-tailscale.sh" /usr/local/sbin/goldenhour-tailscale || exit 0
systemctl reset-failed goldenhour-tailscale.service 2>/dev/null
systemd-run --unit=goldenhour-tailscale --collect /usr/local/sbin/goldenhour-tailscale join || true
systemctl is-active -q goldenhour-tailscale-save.timer ||
  systemd-run --unit=goldenhour-tailscale-save --on-active=1h --on-unit-active=1h /usr/local/sbin/goldenhour-tailscale save || true
exit 0
