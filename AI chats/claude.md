> From: https://claude.ai/chat/6b858e4a-2826-3a5d-9320-b03eab7f4b33

# you asked

message time: 2026-12-29 15:19:56

> "People rarely type a company’s name the way it’s registered. Build a search page over our list of 600 made-up companies that finds the right one anyway. It should:

* Find companies by name, old name or company number, even with a spelling mistake
* Show enough to tell two similar companies apart
* Filter by state and status
* Make it clear when nothing matches, and what to try next"



Your task now is to find github repos or libraries that can be easily intergrated, to enhance search and indexing in a database. Make it compatable with the planned backend. 

Do not create the project, only answer questions for now. 

1) free hosting on GitHub Pages, Vercel, Netlify and its limitations, including choice of "backend" for this. 

2) databases and necessary server side infra, that run within the constrained limits 

3) data indexing, one time before the site is pushed

4) how will the site be optimized for the best client side performance 

5) database software and automatic updates 

6) rough arch diagram and project phases that may be followed 

7) testing and validation 

8) potential roadmap for future deployments- assuming full scale and resouces(EG: CDN, bot protection, data residence compliance)

---

# claude response

I'll check the current hosting limits and library options first, then answer all eight.

**My recommendation:** build a static site with no server and no hosted database. 600 companies is small enough to search entirely in the browser. Your brief doesn't name a backend, so I've assumed this and kept a clean way to add one later.

## Libraries to use

| Job | Pick | Notes |
|---|---|---|
| Typo-tolerant search | [MiniSearch](https://github.com/lucaong/minisearch) | Field boosting, fuzzy and prefix matching, saveable index |
| Simpler alternative | [Fuse.js](https://github.com/krisk/Fuse) | Easier setup, but scans every record, which is fine at 600 |
| Other options | [uFuzzy](https://github.com/leeoniya/uFuzzy), [Orama](https://github.com/oramasearch/orama) | uFuzzy is tiny but has no fields. Orama has more features than you need |
| Swapped letters | [damerau-levenshtein](https://github.com/tad-lispy/node-damerau-levenshtein) | A second pass for "did you mean" |
| Data checks | [Zod](https://github.com/colinhacks/zod) | Rejects bad records at build time |
| Build tool | [Vite](https://github.com/vitejs/vite) | Outputs plain static files |

MiniSearch alone won't be enough. You also need to:
- ignore case, punctuation and suffixes such as Ltd or Pvt
- treat "&" as "and"
- index a no-spaces form, so "North Wind" finds "Northwind"
- match company numbers separately, and label a near number as a suggestion, never an exact hit

## 1) Free hosting

| Host | Free limits | Main catch |
|---|---|---|
| GitHub Pages | 1 GB site, 100 GB a month (soft), 10 builds an hour | Static only, and no online businesses or SaaS |
| Vercel Hobby | 100 GB transfer and 1M function calls a month | Non-commercial use only |
| Netlify Free | 300 credits a month; about 15 GB of traffic or 20 deploys | Sites pause when credits run out |

Use **GitHub Pages** for a demo. For company use, consider Cloudflare Pages, which offers unlimited static bandwidth. For a "backend", use none now. If you need an API later, use Cloudflare Workers, or Vercel functions for non-commercial work.

## 2) Databases within free limits

You don't need one yet: a `companies.json` file in Git is enough. If that changes:

| Option | Free limits | Fit |
|---|---|---|
| Cloudflare D1 (SQLite) | 500 MB per database, 5M rows read a day | Pairs with Workers |
| Turso (SQLite) | 5 GB, 500M rows read a month | Works from any host |
| Neon (Postgres) | 1 GB, no pause for inactivity | Best for fuzzy search, using `pg_trgm` |
| Supabase (Postgres) | 500 MB, pauses after a week idle | Good if you also need logins |

Meilisearch and Typesense are good search servers, but they need an always-running machine, so I'd leave them for later.

## 3) One-time indexing before deploy

1. Validate records: unique company numbers, required fields, known states and statuses.
2. Create the normalised names, old names and number.
3. Write a compact data file, with a content hash in its filename.
4. Run the search tests, and block the deploy if they fail.

At this size, building the index in the browser should take milliseconds. Ship a prebuilt index only if measurement shows it helps, since it can be a bigger download than the data.

## 4) Client-side performance

- My estimate for the data is under 100 KB compressed. Load it once.
- Use plain TypeScript or Preact, system fonts, and no large UI kit.
- Show 20 results at a time, with a very short typing delay.
- Keep the query and filters in the page address, so searches can be shared.
- Skip web workers and service workers unless tests show a need.

Each result should show the current name, matched old name, number, status, state, city and incorporation year. When nothing matches, say so, then offer to clear filters, try fewer words or search by number. If filters are hiding matches, show how many.

## 5) Database software and automatic updates

- **Data:** edit the file through a pull request. GitHub Actions validates, indexes and deploys it on merge.
- **Libraries:** use Dependabot or Renovate, with a lockfile and a 14-day delay on new releases. Merge only when tests pass.
- **Scheduled imports:** GitHub can disable scheduled workflows in public repos after 60 days without activity, so don't rely on them unwatched.

## 6) Architecture and phases

The drawing below shows the build and browser paths.

**Project phases**

1. **Data:** define the fields and include tricky look-alike companies.
2. **Search core:** normalisation, ranking and a test query set.
3. **Interface:** result cards, filters and the no-match state.
4. **Release:** automated deploy, accessibility and speed checks.
5. **Tuning:** add real misspellings as new test cases.

## 7) Testing and validation

Tools: [Vitest](https://github.com/vitest-dev/vitest) for logic, [Playwright](https://github.com/microsoft/playwright) for browsers, [axe-core](https://github.com/dequelabs/axe-core) for accessibility and [Lighthouse CI](https://github.com/GoogleChrome/lighthouse-ci) for speed.

Write about 200 test queries covering typos, old names, numbers, suffixes, look-alike pairs, filters and nonsense input. These targets are a starting proposal:

| Check | Target |
|---|---|
| Right company ranked first | at least 90% |
| Right company in top three | at least 98% |
| Exact number or exact current name | 100% in top results |
| Nonsense queries | show no match |
| Search time on a mid-range phone | under 50 ms |

Keep some queries aside while tuning, so you don't just fit the ranking to the tests.

## 8) Roadmap at full scale

| Stage | Add |
|---|---|
| Thousands of records | Web worker and prebuilt index |
| Hundreds of thousands, or private data | API with Postgres `pg_trgm`, Typesense or Meilisearch |
| Public traffic | CDN caching, rate limits, a web application firewall, and Cloudflare Turnstile on suspicious use |
| Reliability | Monitoring, backups, staging, rollback and zero-downtime reindexing |
| Compliance | Indian or other required region for data, logs and backups; access control and audit trail |

Bot protection can't hide data that the browser downloads. If the list becomes sensitive, move search behind an API.

For residency, made-up companies raise little concern. If you add real personal data, such as director names, India's DPDP duties mostly apply from 13 May 2027. Sector regulators can impose their own localisation rules, so get legal advice; I'm not a lawyer. A global CDN alone doesn't guarantee that data stays in one country.

**To confirm before building:** does "state" mean a geographic state (my assumption), and will this be a demo or used by a business?

---

# you asked

message time: 2026-12-29 15:36:06

FileSure (filesure.in) holds the official records of every Indian company and LLP: master data, directors, financials, filings and the original MCA documents. A small team builds it with the best AI tools available.

Use AI. We expect it. Claude, ChatGPT, Cursor, Copilot, anything you like. We are not testing whether you can work without AI. We are testing how well you work with it: how you prompt it, how you check it, and what you make with it.

There is one task. It takes about 3 hours. Send everything from the [Send your work](https://careers.filesure.in/project/send) tab by Wednesday, 30 December at 11:59 pm India time.
The task: build a company search

People rarely type a company’s name the way it’s registered. Build a search page over our list of 600 made-up companies that finds the right one anyway. It should:

    Find companies by name, old name or company number, even with a spelling mistake
    Show enough to tell two similar companies apart
    Filter by state and status
    Make it clear when nothing matches, and what to try next

[Download the company list (CSV)](https://careers.filesure.in/public/data/companies.csv)

Then put the page online on any free host (GitHub Pages, Vercel, Netlify, …).

How we assess the project. AI steering 35 points, system architecture 20, functionality 20, presentation 15 and design 10. We use automated checks and AI to assess submissions and rank qualified projects for interview slots. Design it as if it were going live on filesure.in tomorrow, for CAs, lawyers and business owners. We will judge:

    How clear and pleasant it is to use, the first time, with no instructions
    Layout, typography, spacing and colour
    How it looks and works on a phone as well as on a laptop
    What it shows when the input is empty, wrong, or very long

What to send

    Live link to the page. It must open for anyone, without signing in.
    Code repository. A public GitHub link, with all your code pushed.
    Your full AI chats. Every conversation you had with AI for this task, unedited. We read them to see how you prompt. For Claude.ai or ChatGPT, share links to the chats, and also save each chat as a Markdown file (.md) in a folder named ai-chats in your repository. Use a chat-export browser extension: it saves the whole chat as Markdown in one click. We need Markdown, not PDF or screenshots. Open the file and check it shows your own messages in full. Don’t ask the AI to write out the chat for you: that is a rewrite, not the chat. We can’t always open share links, and a chat we can’t read counts as not sent. For Claude Code, Cursor or another editor, export the chat history into that same folder.
    A video where you show us your project, as you would in a live interview. About 5 minutes, 10 at most. How to make it is just below.

Without the AI chats and the video, the project is not reviewed.
The video: show us your project, as you would in a live interview

Imagine we are sitting across from you and we say, “Show us what you built.” Share your screen, turn your camera on, and talk us through it. About 5 minutes is enough, 10 at most.

We’d like to hear the story of your project:

    What you built. Open the page and use it, the way a customer would.
    How the parts connect. Trace one example from input to result. What could go wrong and how would you check it? You can use AI throughout. You don’t need to write or explain individual lines of code.
    The decisions you made. What did you choose, and why? What did you decide against?
    How you steered the AI. What did you ask for, and where did you have to change its direction?
    What the AI got wrong. Show us a real example.
    How you fixed it. How did you notice, and what did you do?

Talk to us, don’t read to us. In an interview you wouldn’t read your answers from a page, so please don’t do it here, and don’t ask AI to write a script. A few points on paper are fine. So are pauses, small mistakes and simple English. You built this, so nobody can explain it better than you.

If you read from a script, we can’t take your project forward, because we can’t tell what you understand.
The next round: live, with your AI tools

If we shortlist you, we meet for 30 minutes on a video call. You share your screen, and we ask you to change something in your own page, live, using whatever AI tools you like, while you talk us through it.
What we look at

    Does it work? We’ll search for misspelt names, old names and near-twins.
    Is it well designed? Would a first-time visitor understand it and enjoy it?
    How do you prompt? Clear asks, good context, steering the AI when it goes wrong, not just accepting its first answer.
    Do you understand what you built? Can you explain it simply?

these are the requirements

In addition, I would like to add the following: 

1) autocomplete when typing, similar to google search 
2) option to view all records, and sort by each value easily, similar to most tables on wikipedia (eg: clicking on the arrow to sort date asc/desc, sort by alphabet a-z or z-a, etc 

3) handling commonly misspelled words, eg: american english spellings when the record is in british english, etc. 

Do not work on these, may be implemented after project has preformed as per requirements first. 



Create an .md document describing the entire workflow, what needs to be done and how you decide to do it, so it can be coded and tested on cursor locally

---

# claude response

I'll check the actual company list first, so the plan is built on its real columns and quirks.

I'll turn this into a build plan based on that data, starting with a quick check of the design guidance for the interface section.

I've written the plan as `company-search-build-plan.md`. It covers scope, decisions, search rules, interface, Cursor setup, timed build steps, tests and submission. Your three extra features are in a "Later" section at the end.

The actual company list changes some of my earlier advice:

- **No city column.** To tell companies apart, show company number, state, incorporation date, status and paid-up capital.
- **Many names repeat**, sometimes within the same state, so name and state aren't enough.
- **No search library needed.** The names reuse a small set of words, so your own scorer can handle swapped letters and explain why each result matched.
- **Host on GitHub Pages.** It's free and keeps everything in one repo.

**Before you start**

- **This chat counts.** The brief asks for every AI conversation used for the task, unedited, so export this one too.
- **Write your own Cursor prompts.** The plan gives goals and pass checks for each step, but AI steering is the largest score (35 points).
- **Time:** the deadline is tomorrow night. Aim to get a blank page live in the first half hour and leave a couple of hours for the video and exports.

📦 **Files delivered** · 2026-12-29 15:37
- 📎 **company-search-build-plan.md** · MD · New

---

# you asked

message time: 2026-12-29 20:24:18

New revision: 

DO NOT start work, only edit the plan .md file as per my requirements: 

The site will be hosted on vercel from a github repo. Implement the following: 

mimic functionality and usability of filesure.in 
bm25 
semantic matching 


running on chroma db, with python running the backend handling the indexing and optimization

frontend should follow https://killaislop.com/, the skill will be installed.

---

# claude response

I'll check filesure.in, the killaislop guide and Vercel's Python limits, then edit the plan only.

The research turned up two things that shape the plan. Chroma Cloud has shut down, and open-source Chroma's BM25 index isn't available locally, so I'm updating the file around both.

---
Powered by [AI Exporter](https://saveai.net)
