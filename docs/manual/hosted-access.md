# The version with a sign-in

Somebody can run the app as a service with accounts. You are in such a version if it asks for your email address before
the editor opens. **The normal app has no accounts, and nothing on this page applies to it.**

Photos are edited on your computer here too. The account decides whether you get in, and holds the projects you choose to
back up online.

## Sign in

1. Type your email address and wait for the security check below it.
2. **Continue with email**. There is no password.
3. Open the link in the mail in the same browser. It works once and only for a short time; ask for a new one if it is too
   old.

Your account is made the first time you sign in.

## Free seats and Pro

A certain number of people, usually 10, can use the app for free at the same time. The button at the top right shows it:
**3/10 free** means that three seats are taken, yours included. Your account uses one seat, however many windows you have
open. It is free again when you sign out, and soon after you close the app.

When all are taken you see **All 10 free workspaces are active**:

- **Try a free seat again** when somebody has left. It costs nothing.
- **Get guaranteed access** opens the payment page of Stripe, which shows price, taxes and renewal before you pay. The app
  itself never shows a price or sees your card.

A paid account always gets in. That is the only difference: tools, export and quality are the same. It has nothing to do
with the switch between Essentials and Pro in the menu bar, which only changes how much of the editor you see.

After paying, give it half a minute. If you still do not get in, press **Try again**; your access starts when the payment is
confirmed, not when you come back from the payment page.

## Your account

Click the button at the top right:

- **Manage subscription** (paid) opens Stripe for your card, invoices and cancelling. **Review Pro options** (free) opens the
  payment page. **Save your work first: both leave the app.**
- **Sign out** asks what happens to the work in this browser:
  - **Keep local workspace** on your own computer. Everything is there the next time.
  - **Erase local workspace** on a shared one. It removes open photos, recovery copies, conversations, looks, presets and
    settings. **Saved projects stay**; delete them in Projects first if nobody should see them. Close other windows of the app
    before you do this. If something could not be removed, a message names it.
- **Delete account** deletes your account and the projects you backed up online, photos included, and ends a paid
  subscription at once. This cannot be undone. First download any project that is only under **In cloud** on the Projects page.
  - What is in this browser stays, but you need a new account to open it. If you want that gone too, use the browser's
    "clear site data" for this page afterwards.
  - The service's own backups still hold your email address and the names, notes and small previews of backed-up projects for
    a while.

## Back up a project online

At the bottom of a project, **Cloud backup ▸ Back up this project to your account** sends that one project to the service: its
name, notes and color, the names, ratings and small previews of its photos, and the photos saved in it (up to 50 MB each; a
16-bit photo over that goes along in 8 bits). It is off until you turn it on, for each project separately. A project with more
than 64 photos cannot be backed up. Of a photo that is only linked from your disk, just the name, rating and small preview go
along. Earlier versions and unsaved work stay here. When two computers change the same project, the later one wins.
If a backup cannot finish, the backup stays on and the project says since when it is not backed up and why, with **Try Again**;
after a lost connection it also tries again by itself, waiting longer each time.

## What this version sends

Your email address and a sign that you are active, so that the seat stays yours; for the security check, what Cloudflare
asks your browser; and a project only if you turn on its backup. No photo is sent to edit it. The rest is as in
[What leaves your device](performance-and-privacy.md#what-leaves-your-device).

It needs the internet all the time and cannot be installed as an app.

## When you cannot get in

| You see | What to do |
| --- | --- |
| The security check does not finish | An ad blocker or a strict network may stop it. Allow `challenges.cloudflare.com` or try another network |
| **Workspace access needs attention** | Your seat ran out, for example because the window was in the background for long. **Try again**; your work is still in this browser |
| The same, with a **Support request ID** | Send that number to the support address on the screen |
| **Hosted access is not configured** | The person who runs the service has to fix it: [Running the hosted version](../HOSTED_DEPLOYMENT.md) |
