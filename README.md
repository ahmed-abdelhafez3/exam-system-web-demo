# Exam System: browser demo

A static web version of the Exam Management System desktop app (Python, customtkinter + SQLite).
Same screens, same flow, same validation messages. Plain HTML, CSS and JavaScript with no build
step and no backend: all state lives in `localStorage`, so nothing leaves the browser.

## Run it

Open `index.html` directly, or serve the folder:

```bash
python3 -m http.server 8000
```

## Demo accounts

| Role | Email | Password |
| --- | --- | --- |
| Student | `student@exam.demo` | `Student1234` |
| Admin | `admin@exam.demo` | `Admin1234` |

Use the student account on the student sign-in page, and the admin account behind "Admin sign in".
There is a second seeded student (`sara@exam.demo`) with one finished attempt so the admin attempts
table has data.

## What is in it

- **Student:** login with the desktop app's validation and lockout, exam list with
  available / in progress / completed states, one question at a time with a live timer and an
  autosave indicator, question switcher, submit confirmation, result page with score, pass mark
  and per-question review, and a dashboard that shows the attempt as completed.
- **Admin:** separate login gate, dashboard, exam builder (details, questions, options, correct
  answer, publish / unpublish), students list with create and delete, and an attempts table with
  per-question detail.

## Differences from the desktop app

- The desktop app is single-choice only on the student side; the demo keeps that.
- Answers are graded in the browser instead of in SQLite.
- Login persists across reloads so a running exam keeps its timer; the desktop app asks again.
- Deleting an exam does not prompt a second time about attempts beyond the one confirmation.

## Password reset

The forgot-password screen explains that the static demo has no email or password-reset service,
so it cannot send a reset link. It points users to the demo accounts supplied for the project,
the "Reset demo data" option, or an administrator for real account help. The reset screen does
not change account data or reveal passwords.

## Reset

"Reset demo data" on the login screen restores the seeded exam, accounts and attempt.
