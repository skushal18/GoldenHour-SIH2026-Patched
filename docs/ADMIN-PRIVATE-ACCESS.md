# GoldenHour Admin through Tailscale

Administration opens only on PCs you have added to Tailscale. ER desks, ambulance phones, the police green corridor link and family links work as before, without Tailscale.

You need **all three** to get in: a PC in your Tailscale, your GoldenHour password, and your authenticator code.

## 1. First setup (once, about 10 minutes)

### A. Your Tailscale account and PC
1. Open [tailscale.com](https://tailscale.com), choose **Get started** and sign in, for example with Google. Choose the free **Personal** plan. No card is needed.
2. Turn on two-step sign-in for the account you signed in with. That account can now open the way to Admin.
3. Install Tailscale on your PC from [tailscale.com/download](https://tailscale.com/download), open it and sign in with the same account.

### B. The rule: who may reach the server
1. Open [Access controls](https://login.tailscale.com/admin/acls/file) and choose the JSON editor.
2. Replace everything there with this, then **Save**:

```json
{
  "tagOwners": { "tag:goldenhour": ["autogroup:owner", "autogroup:admin"] },
  "grants": [
    { "src": ["autogroup:owner", "autogroup:admin"], "dst": ["tag:goldenhour"], "ip": ["tcp:443"] }
  ]
}
```

It lets only you, and people you make an Admin in Tailscale, reach the GoldenHour server, on one port. The server cannot reach your PCs, and your PCs cannot reach each other.

### C. The certificate
Open [DNS](https://login.tailscale.com/admin/dns). Check that **MagicDNS** is on, then under **HTTPS Certificates** choose **Enable HTTPS**. Tailscale tells you that the server's name (`gh`) goes on a public list. The name alone gives no access.

### D. The one-use key
1. Open [Settings > Keys](https://login.tailscale.com/admin/settings/keys) and choose **Generate auth key**.
2. **Reusable:** off. **Expiration:** 7 days. **Ephemeral:** off. **Tags:** on, and choose `tag:goldenhour`. If that tag is not in the list, the rule in step B is not saved yet.
3. Choose **Generate key** and copy it. Do not send it to anyone, and do not paste it in a chat.

### E. Save the key in AWS
1. Open [Parameter Store, Create parameter](https://ap-southeast-2.console.aws.amazon.com/systems-manager/parameters/create?region=ap-southeast-2). At the top right the Region must be **Sydney**.
2. **Name:** `/goldenhour/tailscale/join-key` · **Tier:** Standard · **Type:** SecureString · **KMS key source:** My current account, `alias/aws/ssm` · **Value:** paste the key.
3. **Create parameter.** This is free.

**Saving a second key** (the first one was refused, used or expired): open [the saved parameter](https://ap-southeast-2.console.aws.amazon.com/systems-manager/parameters/goldenhour/tailscale/join-key/description?region=ap-southeast-2), choose **Edit**, replace the value and **Save changes**. If [Machines](https://login.tailscale.com/admin/machines) already lists a **gh** that is not connected, remove it first (**⋯ > Remove**), or the server gets the name `gh-1`.

The server uses the key once. From then on its identity is kept in AWS, so each new machine comes back as the same server and the used key is worthless.

## 2. Every day
1. Tailscale starts with Windows. If it is off, choose its icon next to the clock and **Connect**.
2. Open **GoldenHour Admin**. In a browser, or on a phone with Tailscale on: **https://gh.tailb79e89.ts.net/admin/**. It opens only while Tailscale is connected.

| What you see | What to do |
|---|---|
| **Connect to Tailscale** | Turn Tailscale on. The program opens by itself. If Tailscale is already on, GoldenHour has just woken up: wait a minute. |
| **GoldenHour is starting** | It was asleep. Wait 8 to 10 minutes; it opens by itself. |
| **No internet on this PC** | Check the connection. |

![GoldenHour Admin asking for Tailscale](screenshots/admin-connect-tailscale.png)

## 3. Adding a PC
**Your own:** install Tailscale on it and sign in with your account. Install GoldenHour Admin (`GoldenHour-Admin-Setup.exe`).

![GoldenHour Admin setup](screenshots/admin-setup.png)

**Another administrator's:** in Tailscale open [Users](https://login.tailscale.com/admin/users) > **Invite**, and make that person an **Admin**. They install Tailscale with their own account. Give them their own GoldenHour administrator login too. The free plan allows 6 people.

## 4. A PC is lost or stolen
1. Open [Machines](https://login.tailscale.com/admin/machines), find the PC, choose **…** > **Remove**. It can no longer reach Admin.
2. In GoldenHour Admin, open **Security** and end the other sessions, then change your password.
3. If a person leaves, remove them under **Users** as well, and disable their GoldenHour login.

Do not remove the machine called **gh**. That is the server. If it happens, make a new key (1D) and save it over the old value (1E: open the parameter, **Edit**). Then delete the parameter `/goldenhour/tailscale/state` and deploy again.

## 5. The backup way in
For when Tailscale is down, or you have no PC with Tailscale. It needs a browser and your AWS sign-in.

1. If GoldenHour is asleep, open <https://d1k7k7ahunvfhc.cloudfront.net/wake> and wait until <https://d1k7k7ahunvfhc.cloudfront.net/health> answers.
2. Open [Run Command, goldenhour-admin-emergency](https://ap-southeast-2.console.aws.amazon.com/systems-manager/run-command/send-command?region=ap-southeast-2&documentName=goldenhour-admin-emergency).
3. **Door:** open. Under **Targets** choose **Choose instances manually** and tick **goldenhour-prod**. Choose **Run**.
4. Open <https://d1k7k7ahunvfhc.cloudfront.net/admin/> and sign in, with password and authenticator code as always.

The door closes by itself after 60 minutes, and anyone signed in that way is out. To close it sooner, run the same command with **Door:** close. Each opening is written to the audit log.

**If the server itself is broken:** someone with the code can switch the private door off and deploy:

```bash
aws cloudformation deploy --stack-name goldenhour --template-file infra/goldenhour.yaml --s3-bucket <artifacts bucket> --s3-prefix cfn --capabilities CAPABILITY_NAMED_IAM --parameter-overrides AdminPrivate=off
```

## 6. How it works
- The server listens twice. The public door (CloudFront) refuses the admin pages, `/api/v1/admin/…`, administrator sign-in and every administrator session. The private door listens only inside the machine, and only Tailscale passes requests to it. The door is told apart by the listening socket, not by anything in the request (`backend/src/services/adminDoor.js`).
- `infra/eb/tailscale/goldenhour-tailscale.sh` joins each new machine, and keeps the server's identity and certificate in Parameter Store under `/goldenhour/tailscale/`, encrypted, in free Standard parameters.
- `/wake` stays public. It starts the server and shows nothing.
- Setting: `AdminPrivate` in `infra/goldenhour.yaml` (`on` or `off`).
- Tests: `backend/tests/admin-door.test.js` and the "admin through Tailscale" part of `desktop/tests/desktop.test.js`.

**Tailscale's free plan is for non-commercial use.** Before real hospitals depend on GoldenHour, move to a paid plan or another VPN.
