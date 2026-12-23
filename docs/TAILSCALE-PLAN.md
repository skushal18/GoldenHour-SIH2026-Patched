# Plan: GoldenHour Admin only through Tailscale

Status: **approved; being carried out.** Step 1 (both doors, built and tested with the setting off) is done. Daily use, setup and the backup way in: [ADMIN-PRIVATE-ACCESS.md](ADMIN-PRIVATE-ACCESS.md).

## 1. Does the free plan fit?

| | Free Personal plan | GoldenHour needs |
|---|---|---|
| People | [6 users](https://tailscale.com/docs/account/manage-plans/free-plans-discounts) | administrators only, a few |
| Servers | [up to 50 tagged resources](https://tailscale.com/pricing) | 1 |
| Allowed use | **[non-commercial only](https://tailscale.com/docs/reference/faq/pricing)**, described as for individuals at home | a student project now; perhaps real hospitals later |

- **The limits fit.** Six people and one server are enough.
- **The terms fit a student project and a demo, not a paid or official service.** Before a real rollout with hospitals, move to a paid plan ([non-profits and education can ask for 50% off](https://tailscale.com/docs/account/manage-plans/free-plans-discounts)), or replace Tailscale with WireGuard on the same server. WireGuard has no licence limit, but each PC is set up by hand.
- **Cost of this plan: 0.** No new server, load balancer, NAT gateway or Secrets Manager secret. The key goes in a [standard Parameter Store parameter, which has no charge](https://aws.amazon.com/systems-manager/pricing/).

## 2. How it will work

```text
Administrator's PC ── Tailscale ──► GoldenHour server, private door ──► Admin pages and all admin requests
ER desks, ambulances, police, families ── internet ──► public address ──► everything else (admin refused)
Anyone ── internet ──► /wake ──► starts the server (shows no data)
```

1. **Two doors into the same server.** The public door is today's address. The private door listens only inside the server, and only Tailscale can reach it. The server decides by which door a request used, not by a header that could be faked.
2. **The public door refuses every admin request:** the admin pages, `/api/v1/admin/…`, administrator sign-in, and any administrator session. `/admin/` on the public address becomes a short page saying "Connect to Tailscale".
3. **A new machine keeps the same private address.** GoldenHour sleeps when idle, and AWS may start another machine. Tailscale can [keep the server's identity in AWS](https://tailscale.com/docs/reference/tailscaled) instead of on the machine, so each new machine comes back as the same server. The join key is used once.
4. **Waking.** `/wake` stays public and only starts the server. The Admin program calls it, shows "GoldenHour is starting", then connects privately.
5. **The Admin program** uses the private address. With Tailscale off it shows **Connect to Tailscale** with a *Try again* button.
6. **Who may enter.** A Tailscale rule lets only named administrators reach this server, on one port. The server itself can reach none of their PCs. The GoldenHour password and authenticator code are still needed.
7. **A lost PC** is removed in Tailscale and loses the private address. The GoldenHour session is ended too.

The private name ends in `.ts.net` and [appears in a public certificate list](https://tailscale.com/docs/how-to/set-up-https-certificates), so the server will be called `gh`, which says nothing about hospitals. Knowing the name does not give access.

## 3. The backup way in

Built and tested **before** the public door closes:

- **Emergency switch, needs only a browser.** Sign in to the AWS console, open Systems Manager > Run Command, choose `goldenhour-admin-emergency` and press Run. Public admin sign-in opens for 60 minutes and then closes by itself. Password and authenticator code are still required, and it is written to the audit log.
- **If the server itself is broken,** deploying again with the setting `ADMIN_PRIVATE=off` reopens the public door.

## 4. What only you can do (about 10 minutes)

I will give exact clicks when we start. In short:

1. Create a free Tailscale account and install Tailscale on your PC.
2. In Tailscale, paste the access rule I give you, then create a one-use key with the tag `tag:goldenhour`.
3. Save that key **in AWS, never in chat**: AWS console > Systems Manager > Parameter Store > Create parameter. Name `/goldenhour/tailscale/join-key`, tier *Standard*, type *SecureString*.

## 5. Order of work

| Step | Live effect | Can be undone |
|---|---|---|
| 1. Build and test the two doors here, with the setting off | none | – |
| 2. You do the three things above | none | yes |
| 3. The live server joins Tailscale; the private address works beside the public one | short restart | yes |
| 4. Test: private admin works, a replaced server returns with the same address, waking works | server is replaced once | yes |
| 5. Test the emergency switch | none | yes |
| 6. **You confirm Admin opens on your PC. Only then** the public door closes for admin | public admin stops | yes, by the switch |
| 7. Test: refused with Tailscale off, a removed device loses access, ER desk, ambulance, police and family links still work without it | none | – |
| 8. New Admin setup file and a step-by-step guide with screenshots | none | – |

## 6. Risks

- **Tailscale outage:** new admin connections may fail. ER desks and ambulances are not affected. The emergency switch covers it.
- **Your Tailscale account becomes a key to Admin.** Turn on two-step sign-in for the Google account you use for it.
- **Not yet proven here:** keeping one identity across replaced servers is documented and used by others, but it is tested on our server in step 4. If it fails, each machine joins as a new, temporary device instead.
