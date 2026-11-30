# Private Access: Interaction Design

## Screens

| Path | Who | What changes |
|---|---|---|
| `/` (Home) | anyone | **Host a game** on a device without host access opens the host-code sheet first. With host access, it goes straight to the name prompt. Code field + **Join** unchanged. |
| Host-code sheet (over Home) | host device | "Schmegettes is invite-only", code field, **Continue** |
| `/join/{code}` | phones | Unchanged |
| `/admin/people` (from `/admin`, grantors only; **not yet implemented**) | grantor | App admins: list, add, remove |
| `/admin` (from Home's **Admin** row, admins only) | admin | Current host code (hidden until tapped), Copy, Rotate now |
| devtools → **Admin** (local only, never deployed) | admin | Current host code, rotate now, hosts list |

## States of the host device

```text
no host access ──Host a game──▶ entering host code ──code ok──▶ name ──▶ lobby (as today)
       ▲                              │
       └──────────── Cancel ──────────┘
host access ──Host a game──▶ name ──▶ lobby
host access ──removed by admin──▶ (next Start / Rematch refused; next Host a game asks for a code)
```

## Flows

### First time hosting

1. On Home, the host presses **Host a game**.
2. Host-code sheet:

```text
┌──────────────────────────────────────────┐
│  Schmegettes is invite-only               │
│  Enter the host code you were given.      │
│                                           │
│  [ K7RX-M2PQ  ]                           │
│                                           │
│  [ Continue ]                    Cancel   │
└──────────────────────────────────────────┘
```

   - The field upper-cases as you type and adds the dash after 4 characters. **Continue** is enabled at 8 characters.
3. Code accepted: the sheet closes, and the usual "What's your name?" prompt opens, then the lobby ([lobby](../lobby/interaction-design.md#host-a-game-host-device)).

Later visits on that device skip step 2.

### Join (phone)

Unchanged: room code, then name, then the buzzer. No host-code prompt ever appears on a phone that only joins.

## Edge cases

| Situation | What happens |
|---|---|
| Wrong code, or a code that rotated more than 5 minutes ago | Under the field: "That code didn't work." The field keeps the text so a typo can be fixed. |
| Code read out at 12:44, typed at 12:47 (rotated at 12:45) | Accepted: the previous code works for 5 minutes after it rotates. |
| Code typed after the admin pressed **Rotate now** | "That code didn't work." No grace period after a manual rotate. |
| 5 tries in a minute | "Too many tries. Wait a minute and try again." **Continue** is disabled for the rest of the minute. |
| Two people enter the same code at the same moment | Both get host access. Each shows up as a separate host on the admin page. |
| Someone enters the code who already has host access (on another device, signed in) | Accepted; nothing changes. They stay one host, not two. |
| Host access removed while in the lobby | **Start** fails: "Your host access was removed, so you can't start games." The room stays open until it closes as usual. |
| Host access removed during a game | The game plays to the end. **Rematch** fails with the same message. |
| Host cleared browser data, or uses a new device | **Host a game** asks for a code again. Their old games stay with the old device's account. |
| A device without host access calls the API directly (create room, Start) | Refused by the server. Nothing is created and no clue is read. |
| A host joins someone else's room by code | Works like any contestant. Host access isn't needed or used. |
| Lobby open at release with a host who has no access | Start is refused. The lobby closes after 30 minutes idle. |

## Admin screen in the app (`/admin`)

Built in `web/src/pages/Admin.tsx`. Rules: [feature brief](./feature-brief.md#admin-screen-in-the-app). A [menu screen](../../architecture/design-system.md#menu-screens), like Account.

**Home**, for an admin only: one more row in the Host a game / My games list, after Stats.

```text
│ │ ▣ Admin                      › │ │
│ │   Host code                    │ │
```

**`/admin`:**

```text
┌────────────────────────────────────┐
│ ‹ Home                             │
│ ADMIN                              │
│ Staging                            │  ◀ environment, red on production
│ ┌────────────────────────────────┐ │
│ │ HOST CODE                      │ │
│ │   ••••-••••         [ Show ]   │ │
│ │   [        Copy code       ]   │ │
│ │   Changes at 1:30 PM           │ │
│ │   Previous code works until    │ │
│ │   12:50 PM                     │ │
│ └────────────────────────────────┘ │
│   [        Rotate now          ]   │  ◀ ghost, red text
│  Hosts and notes are on the        │
│  devtools admin page.              │
└────────────────────────────────────┘
```

- The code is masked (`••••-••••`) every time the screen opens. **Show** reveals `K7RX-M2PQ` in Oswald, large enough to read aloud, and becomes **Hide**. Leaving the screen or locking the phone hides it again.
- **Copy code** copies it with the dash, shown or not, and toasts "Copied". Where the clipboard is blocked, it shows the code instead.
- Times are in the device's own time zone (the devtools page uses UTC). The code and times update on their own at rotation, without a reload, and the new code starts masked.
- **Rotate now** asks the same question as the admin page: "Retire K7RX-M2PQ now? Anyone who hasn't used it yet will need the new code." → **Rotate** / Cancel. The confirmation names the code even when it's masked: it's the admin's own phone. The new code appears masked.
- The environment line names it (Local, Staging, Production), with Production in red, as on the admin page.
- Laid out for a phone held upright and for the host device in landscape (844 × 390, no scrolling).

### Edge cases (admin screen)

| Situation | What happens |
|---|---|
| A signed-in account that isn't an admin, or a guest, opens `/admin` | Home, as for an unknown page. No Admin row on Home |
| The admin's session expires on `/admin` | The next action opens sign-in; after it, back to `/admin` |
| The admin is taken off the admin list while on `/admin` | The next refresh or action goes to Home, and the Admin row is gone |
| Two admins press Rotate now at once | One new code results; both screens show it |
| The api can't be reached | "Couldn't load the host code" with **Try again**. Nothing is stored on the device |
| The admin opens `/admin` on the host device while it's mirrored | The code stays masked until Show. Copy works without showing it |
| Rotation happens while the code is shown | The new code replaces it, masked |

## App admins (`/admin/people`)

**Not yet implemented.** Rules: [feature brief](./feature-brief.md#granting-admin-access-in-the-app). A [menu screen](../../architecture/design-system.md#menu-screens).

**On `/admin`:** a grantor sees one more row under **Rotate now**: **App admins** · "Who can see the host code". Other admins don't. The line "Hosts and notes are on the devtools admin page" shows for full admins and grantors, not for app admins.

```text
┌────────────────────────────────────┐
│ ‹ Admin                            │
│ APP ADMINS                         │
│ Staging                            │  ◀ red on production
│ They can see and rotate the host   │
│ code. Nothing else.                │
│ [         Add an admin          ]  │
│ ┌────────────────────────────────┐ │
│ │ Sam                          › │ │
│ │ Added Nov 30 by Alex          │ │
│ │ Priya                        › │ │
│ │ Added Dec 2 by Alex           │ │
│ └────────────────────────────────┘ │
└────────────────────────────────────┘
```

- Newest first. **No emails in the list**: the phone may be mirrored to the TV. An account with no name shows "No name". Full admins and grantors aren't listed.
- Nobody yet: "No app admins yet."

**Add an admin** (a sheet, two steps):

1. "What's the email on their account?" Field, **Continue** / Cancel. Continue is off until the field looks like an email.
2. The check:

```text
┌────────────────────────────────────┐
│  Is this the right person?          │
│  Sam                                │
│  Account created Nov 12, 2026       │
│  sam@example.com                    │
│                                     │
│  Anyone can sign up with any email. │
│  Ask them if you're not sure.       │
│                                     │
│  They'll be able to see and rotate  │
│  the host code.                     │
│  [     Give admin access     ]      │
│  [        Not them           ]      │
└────────────────────────────────────┘
```

- **Give admin access** closes the sheet, puts them at the top of the list, and toasts "Sam is an admin now". **Not them** returns to step 1 with the email kept.
- On production, the environment name is in red on the check too.

**Remove:** tapping a row opens a sheet with the name, email, and when and by whom they were added: "Remove admin access for Sam? They may have seen the current host code, and they keep any host access." → **Remove** / Cancel. Once removed, the sheet offers **Rotate the host code** / **Done**. Rotate there goes ahead without asking again.

### Edge cases (app admins)

| Situation | What happens |
|---|---|
| No account has that email | "No account with that email. They need to create one first." The email is kept |
| The email's account is already an app admin, a full admin, or the grantor's own | "That account is already an admin." |
| The account has no name | The check shows "No name" with the creation date |
| The account is deleted, or the email moves to another account, after the check | Nothing is granted: "That account has changed. Check it again." Back to step 1 |
| Two grantors add the same person at once | One app admin; both see success. The list shows who was first |
| Two grantors remove the same person at once | Both see them removed. One audit entry |
| The answer to **Give admin access** or **Remove** is lost (connection) | "Check your connection, then try again." Trying again is safe |
| An app admin, full admin, or anyone else opens `/admin/people` | An admin goes to `/admin`; anyone else goes Home |
| The owner unmarks the grantor while they're on it | The next action goes to `/admin`, without the App admins row |
| An app admin is removed while on `/admin` | The next refresh or action goes Home, and the Admin row is gone. A code already on screen can't be taken back, so the grantor is offered Rotate |
| An app admin is removed during a game they host | The game isn't affected: host access is separate |
| Too many actions in a minute | "Too many tries. Wait a minute and try again." Adding two people in a row must not reach it |
| The app admin signs in on another phone | Admin there too: it belongs to the account |
| The app admin signs out, or plays as a guest | No Admin row on that device until they sign in |
| `/admin/people` while mirrored to the TV | Only names and dates show. Emails appear only in the add and remove sheets |

## Admin page (devtools)

In devtools (`devtools/src/admin/`), above the design prototypes. Locally the seeded code `DEVS-TEST` never rotates on its own; the page says so.

### Sign in

```text
┌──────────────────────────────────────────┐
│  Admin                                    │
│  Environment  ( ) Local  (•) Staging      │
│               ( ) Production              │
│  Email     [ wyatt@…            ]         │
│  Password  [ ••••••••           ]         │
│                                           │
│  [ Sign in ]                              │
└──────────────────────────────────────────┘
```

- Production is shown in red everywhere on the page once chosen, so it's never mistaken for staging.
- Not on the admin list, or wrong password: "Can't sign in as an admin here." (Same message for both, so the page doesn't reveal who is an admin.)
- Signing in here is separate from the web app: it doesn't sign the browser into the game.

### Signed in

```text
┌──────────────────────────────────────────────────────────┐
│  STAGING · wyatt@…                             Sign out    │
│                                                            │
│  Host code      K7RX-M2PQ          [ Copy ]                │
│                 Changes in 31 min (13:30 UTC)              │
│                 Previous code works until 12:50            │
│                 [ Rotate now ]                             │
│                                                            │
│  Hosts (4)                                                 │
│  sam@example.com     since Nov 12   "Thursday trivia" ✎  Remove │
│  Guest · "Priya"     since Nov 17   —                ✎  Remove │
│  …                                                         │
└──────────────────────────────────────────────────────────┘
```

- The code and countdown update on their own; at rotation the new code appears without a reload.
- **Rotate now** asks first: "Retire K7RX-M2PQ now? Anyone who hasn't used it yet will need the new code." → **Rotate** / Cancel.
- **Remove** asks first: "Remove host access for sam@example.com? Their next create, Start, or Rematch will be refused." → **Remove** / Cancel. The row disappears.
- Hosts are listed newest first. A host's note is the admin's own label; hosts never see it.

### Edge cases

| Situation | What happens |
|---|---|
| An app admin signs in (**not yet implemented**) | "Can't sign in as an admin here." |
| Session expires while the page is open | The next action returns to sign-in, with the environment kept. |
| Admin removed from the admin list while signed in | The next action shows "Can't sign in as an admin here." |
| Two admins press **Rotate now** at once | One new code results; both pages show it. |
| Admin removes their own host access | Allowed. Admin and host access are separate. |
| The environment is unreachable | "Can't reach {environment}." with **Try again**. Nothing is cached on the computer. |
