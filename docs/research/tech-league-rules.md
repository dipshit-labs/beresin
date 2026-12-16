# Tech League software and demo rules

As of 17 December 2026, the public organizer sources reviewed do not supersede the team-supplied *Guidebook Software Development Competition* (the Guidebook). The local 29-page PDF, the [public Guidebook][guidebook], and the PDF in the organizer's [7 December release][release] have identical SHA-256 hashes. The release replaced an older 27-page export and made the code freeze explicit on the category page. That wording is already in the local Guidebook (pp. 8 and 21).

## What dated announcements confirm

- The [28 November category announcement][categories], slides 2 and 5, says AI can assist with the work. It describes a working web, mobile or desktop app that takes autonomous actions through tools, requires human approval for critical actions, and is demonstrated in the Final. It does not describe which implementation tasks AI can take on.
- The [29 November timeline][calendar] matches the Guidebook (p. 5) on the 6 January 2027 Preliminary deadline, 12 January technical meeting, 17 January Final, and 19 January end of voting. The [10 December announcement][december] repeats the 6 January deadline and the 17 January online Final. The [public schedule][schedule] and [category page][track] confirm the Preliminary cutoff of 23:59 WIB.

## Rules by topic

- **Agent action and approval.** A working app must break down tasks and execute real actions through tools. A text-only chatbot does not qualify. Humans set the goal and must approve critical actions before the agent executes them permanently. Existing model APIs are allowed if the app meets those requirements. (Guidebook, pp. 7, 15 and 28; [category page][track].)
- **Independent testing.** Preliminary judges review a public GitHub or GitLab repo and independently test the deployed app or runnable release. A web app can require login if judges are given a demo account. The Preliminary rubric uses the video and independent deployment testing to check agent action and human control. (Guidebook, pp. 17 and 23; [category page][track].)
- **Preliminary video and data.** Record one continuous take, 90 seconds to 3 minutes, at 720p or higher, using the same version as the submitted deployment and repo. Show the full user flow, visible tool execution and human approval before a critical action. The video and Final pitch deck require synthetic data or open data used under its license. The general written-consent exception for real personal data does not change those express requirements. (Guidebook, pp. 13, 18, 20 and 21.)
- **Final demo.** The 17 January Final is on Zoom. Registered team members screen-share working software within 10 minutes for presentation and demo, then have 10 minutes for questions. A backup recording of the frozen version is required. If the demo fails, teams have up to two minutes within the running presentation timer to recover before switching to the recording. (Guidebook, pp. 8, 9 and 21 to 22; [FAQ][faq], question 14.)
- **Code freeze and availability.** No source code, architecture or core feature changes after 6 January 2027 at 23:59 WIB. Restarts, redeploys at the same commit, hosting or quota renewals, API key replenishment, dummy demo account maintenance and a new backup recording of the frozen build are allowed. The app or release and video must remain accessible through 19 January at 23:59 WIB. The poster preview must work without login through that cutoff. Keeping the app available for 30 January Awarding is encouraged, not required. (Guidebook, pp. 5, 8, 17 to 18 and 21; [category page][track]; [FAQ][faq], question 13.)
- **AI-assisted implementation and disclosure.** The Guidebook permits AI as an aid and lists brainstorming, documentation, debugging and refactoring. It separately prohibits outside parties from doing core logic, the main interface or architecture. The [public originality template][originality] asks teams to name the AI tools and parts of the work they assisted with, and says the team owns responsibility for the work without handing it off. The Final pitch deck must also declare AI tool use. Undeclared AI or third-party work can lead to disqualification and award revocation. Neither the public template nor the FAQ expressly permits delegating feature implementation to a coding agent, even with disclosure. (Guidebook, pp. 12, 19 to 21 and 25; [FAQ][faq], question 11.)

## Limits of public verification

The [organizer site][organizer] links to the competition site. The category page, schedule, FAQ and template have no visible publication or revision date. The [Dashboard help page][help] requires sign-in. This review did not cover notices behind that sign-in, private communications or unavailable Instagram content. The Guidebook says the organizer can announce changes to the schedule or format (pp. 5 and 26). The scheduled 12 January meeting is not evidence of a clarification as of this review.

[guidebook]: https://league.gdgocipb.com/league/guidebook/software-development.pdf
[release]: https://github.com/gdgoc-ipb-university/gdgoc-web/commit/a756dc95291ab2e5ae5ccb3a9fdfb10f811053dc
[categories]: https://www.instagram.com/p/DgR58grkxyD/
[calendar]: https://www.instagram.com/p/DgU4WP4k-iS/
[december]: https://www.instagram.com/p/DgwI1UXEXl4/
[schedule]: https://league.gdgocipb.com/jadwal
[track]: https://league.gdgocipb.com/kategori/software-development
[faq]: https://league.gdgocipb.com/faq#lomba
[originality]: https://ipb.link/orisinalitas-tech-league
[organizer]: https://www.gdgocipb.com/
[help]: https://league.gdgocipb.com/peserta/bantuan
