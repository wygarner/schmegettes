---
task-type: enhancement
task-title: "Chosen admins give people the app's Admin screen"
---
**Task Type:** Enhancement (private access).

**Product docs:** `docs/product-docs/features/private-access/feature-brief.md` ("Granting admin access in the app", "Decisions (2026-11-30)") and `interaction-design.md` ("App admins"). They hold every rule, screen, message and edge case. The implementation PR removes their "Not yet implemented" marks.

**Problem:** Only the owner can add an admin, in the Supabase SQL editor. And there is one level of admin: whoever is added to hand out the host code can also see hosts' emails, remove hosts, post notices to every player, read the audit log, and open a player's data through the admin API.

**Outcomes:**
- An admin the owner has chosen gives someone the app's Admin screen from their phone in under a minute, and takes it away as easily.
- That person can read, copy and rotate the host code, and nothing more.
- The owner learns of every grant.

**Player flow:**
1. The owner marks a full admin as a grantor in SQL, once per environment.
2. On `/admin` the grantor taps **App admins**, then **Add an admin**, and types the account's email.
3. The app shows the account's name and creation date. **Give admin access** confirms; the grant goes to the account shown.
4. The person sees the **Admin** row the next time Home loads. Nothing is sent.
5. To remove: tap the person → **Remove** → optionally **Rotate the host code**. Removal applies at their next admin request.

**Success Criteria:**
- An app admin can read and rotate the host code in the app. Every other `/v1/admin/*` route, every other admin function called directly in the database, and the devtools page refuse them exactly as they refuse a non-admin. A test covers every admin function, and fails for a new one that isn't classified.
- Only a grantor can look up an email, list, add or remove app admins. A full admin who isn't a grantor, an app admin, a player, a guest and a signed-out caller get the missing-page answer, including for lookups.
- No route or function reachable from the app makes a full admin or a grantor, or removes one.
- A guest can't be granted. An unknown email, an existing admin, and the grantor's own email get the messages in the spec.
- If the checked account is deleted and its email re-registered before the confirmation, nothing is granted.
- Two grantors adding or removing the same person at once end with one result and one audit entry.
- Each grant and removal is in the audit log with actor and subject; each grant logs a warning that alerts the owner, like staff access. No email appears in a log, an audit entry, or a URL.
- Opening `/admin`, opening App admins, and adding two people within a minute doesn't hit the rate limit. Guessing emails does.
- No email is on screen outside the add and remove sheets.
- Everyone who is an admin today keeps everything they have.

**Out of scope:** full admins or grantors made anywhere but SQL; levels other than these three; access that expires; a limit on the number of app admins; hosts, notes and notices in the app; app admins in devtools; telling the person they were added; asking for the grantor's password again.

**Assumptions (owner may change):**
- Any grantor can remove any app admin, not only those they added.
- Removal offers **Rotate now** but doesn't do it, and doesn't remove host access.
- A grantor isn't asked for their password again. An unlocked grantor's phone could add app admins; the alert and removal limit the damage.
