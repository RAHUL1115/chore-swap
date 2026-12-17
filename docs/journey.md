# Chore Swap — journey and planning (in progress)

## Choosing the idea

I received the assignment on December 16 at 4 PM and started looking for an idea to implement or try. Money Manager and Quick Split were already implemented, so they were not options to build from scratch, although they could still be refined or enhanced.

I asked Claude and ChatGPT for ideas, but their suggestions included LLM-powered apps and apps that were already built or could only be refined. I was not happy with those options. I then used ChatGPT Skydive to control my computer and visit Reddit, looking at problems people were facing, how they might be solved, and whether solutions already existed.

I also considered an idea about stocks and stock strategies for the Indian markets. But the data wasn't readily available, and building and arranging it within the short timeframe would be problematic. I had tried it 6–8 months earlier and it hadn't worked, so I did not want to go down that route again. That is why I chose something simple.

I shortlisted Tiny CRM and Chore Swap, then moved forward with Chore Swap. It is relatable and visual, with a clear demo of assigning chores, requesting a swap, accepting it and updating the board. Even though similar solutions were available, I could not think of another problem I should solve, and I did not yet know how this type of app worked. I thought it might be the right application to choose and build for the assignment. Tiny CRM remains an option for a business-focused demo.

## Similar products

I looked at similar products for reference. Sweepy uses room-based chores, cleanliness indicators, scheduling and points. Chore Chores describes difficulty, frequency and fair automatic assignments. ShipShape lists shared chores, rotation, handoff or swap. Swapping is not a new idea; ShipShape's approval flow and the products' underlying tech stacks were not verified.

## MVP plan

I asked Claude for an MVP feature, screen and flow plan before making a design. Its initial proposal included a chore board, effort totals and an accept/decline swap flow. I then asked it to clarify effort accounting, stale or conflicting swap requests, empty/error states, demo limits, the schedule and the first audience.

The direction is to build from scratch. Twenty-four hours is a soft target, not a hard cutoff; essential MVP features should not be removed just to meet it. Whatever is built should be polished.

After I clarified the target, Claude revised its proposal. It estimated 35–45 working hours for a polished MVP including design, assuming one experienced developer who also designs and no backend. The core swap flow could be ready around 22–28 hours. These are estimates, not commitments.

The proposed demo includes a weekly board, chore management, swap requests and responses, before/after effort totals, request history, an activity log and a lightest-load suggestion. It would use saved demo data and a "viewing as" switcher, not real accounts, syncing or notifications. Recurring chores and one-way cover requests are proposed for later.

Still open: the first audience (roommates or families), the final scope and demo setup, what happens when a chore changes during a pending swap, and whether an assigned owner can be changed outside a swap. Claude's options are not settled decisions. No design has been created yet.

## Design

For the design, I want a polished responsive web app for both phone and desktop. I first considered asking Claude Design directly, then chose to ask GPT-6.3 Astra Medium for a detailed design system before moving to Claude Design. I gave it the Chore Swap requirements and the proposed flows, and asked for the theme, design language and practical system guidance. I also asked for a very feel-good visual design and animations, with specific motion guidance and reduced-motion alternatives. Astra is still working; the plan is to format its guidance for Claude Design after it finishes.

Astra has begun proposing a visual theme it calls "Fresh Home": a warm, modern and slightly playful shared-home feel, with ivory and white surfaces, eucalyptus green, a sparing lime accent, rounded elements and small household illustrations. Its developing system includes specific color, type, spacing, icon and motion guidance. It proposes making chore completion satisfying and a valid swap the memorable interaction, while keeping ownership changes and workload feedback clear. These are design recommendations, not yet a finished screen design or settled product decisions.

Astra's developing motion guidance uses small, interruptible transitions for completion, swaps and workload changes, with immediate or quieter alternatives for reduced motion. It recommends selective celebration rather than full-screen confetti for routine actions. While it continued, I prepared an unsent Claude Design brief summarizing the proposed demo and asking for desktop and phone screens, clear states and feel-good design. The brief explicitly keeps the audience and swap rules open; I will add Astra's finished guidance before sending it.

Astra finished its detailed system, including a concise Claude Design handoff and provisional product assumptions. I attached the full guidance to the responsive Chore Swap brief, keeping the open decisions labeled as open, and sent it to Claude Design. Claude has started working; the screen design is not yet complete.


## From design to spec

With the design ready, I used Claude Code (Opus 5.5) to brainstorm and turn it into a spec. Before writing anything, it grilled me on every loose end: what happens when a chore changes during a pending swap, who can complete a chore, whether an owner can be changed outside a swap. Answering those settled the swap rules. I chose Next.js, Tailwind and Supabase as the stack.

## Getting a second opinion

To get a fresh pair of eyes, I gave the spec to Codex with GPT-6.3 Astra for review. It came back with "not ready to build". Signing in alone shouldn't let you see a household, two people acting at once could corrupt the board, and the demo wasn't thought through. I took most of its fixes as they were and decided the rest myself.

The hardest part was the account model. My first ideas were for a household owner to create users and set their passwords, and then for one person to have several logins. Walking through real examples showed both were wrong. I settled on one login per person, joining households by invite link, and a private demo household for every account where you can switch between four sample people.

By then the spec was too big to work with, so I split it in two: the core app with the demo, then real households and invites.

## Building

Claude broke the first spec into tickets with dependencies, so background agents could build them test-first and in parallel. I kept the database design decisions for myself. Along the way, Supabase still had email confirmation on, and my network couldn't reach its database directly, so we switched to the IPv4 pooler.

The whole first spec was built in an evening by agents working in parallel, with me answering only the database questions they raised. Testing in a real browser turned up a bug the unit tests had missed: live updates were silently failing because the connection opened without the user's sign-in. A final code review caught two more problems: notifications that stacked on top of each other, and a database lock that was taken before checking permission. All three were fixed before I closed the tickets.

When I tried the finished build myself, it felt like landing among strangers: the demo had no "me", nothing explained what to do, and there was no page listing my homes. Instead of reopening Spec 1, I wrote a small Spec 3 that adds three things: my name in the demo, a hands-on guided tour, and a Households page.

Specs 1 and 3 were merged, and I deployed the app to Vercel myself. Then I moved to Spec 2, real Households with Invites. It went the same way as before: I agree the database design first, and agents build the rest.

Spec 2 followed the same rhythm, and was quicker. I settled the database questions up front, then six agents built the tickets side by side. The code review found two things worth my call: the Invite page was quietly running the join just to display itself, and the pending Invites were missing from the Households page. Both were fixed before the PR.

## App ideas and references

### Shortlist

**Tiny CRM / follow-up desk:** Track enquiries, the next action and its due date. Surface overdue or missing follow-ups, allow an editable nudge, snooze or close, and export. A 24-hour demo can use synthetic data without a live inbox or sending.

**Chore Swap:** A shared household chore board that makes responsibilities visible and lets people exchange tasks. The proposed demo addresses roommate coordination; it is a concept, not a validated fix.

### Existing alternatives / visual references

#### For Tiny CRM

- **OnePageCRM:** Its Action Stream is a color-coded list of contacts and next actions sorted by urgency. https://help.onepagecrm.com/article/711-action-stream
- **Less Annoying CRM:** Contacts, tasks, calendar and pipeline; the site offers a public live demo. https://www.lessannoyingcrm.com/
- **Zoho Bigin:** Tasks, events and calls organized as activities linked to records. https://www.bigin.com/features/activity-management.html

#### For Chore Swap

- **Sweepy:** Shared cleaning workload, chore lists, visual cleanliness indicators, leaderboard and scheduling. https://sweepy.com/
- **Nipto:** Assign and schedule chores, earn points and compete weekly. Screenshots: https://play.google.com/store/apps/details?id=com.nipto.niptoapp

Sweepy and Nipto are adjacent to Chore Swap; a dedicated swap flow was not verified.
