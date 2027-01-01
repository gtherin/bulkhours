# Changelog

## 1.13.0 — 2027-01-01

- When the model you chose is down, a backup answers and the chat says so over the answer: the name of the model that really gave it, and that yours was unavailable. It stays in the chat's record. MaQI's gateway has backups for each model since today.

## 1.12.2 — 2027-01-01

- MaQI: the code model is GLM 5.4, same price as GLM 5.3, and it reads images you paste. Fast is the December version of DeepSeek V4.1 Flash.

## 1.12.1 — 2026-12-28

- On MaQI the chats you leave open are remembered with your account: they come back in another browser, another folder, and in both JupyterLab and VS Code. Before, VS Code kept them in the browser. A chat leaves the tabs only when you close it.
- Opening a chat from the list before the panel had started no longer drops the other open chats.

## 1.12.0 — 2026-12-24

- The list of chats (+, All chats) also searches what was said: your questions and the answers in all your chats, archived ones included. Every word must be in the same message, "in quotes" as written; case and accents do not count. A message picked opens its chat there, its words marked.
- Not searched: the thinking, what commands printed, chats still in JupyterLab's old format, and colleagues' chats you only read.

## 1.11.0 — 2026-12-24

- "Show me each edit first" (the folder's button): the question shows the lines that would change, on the file as it is now, before anything is written. Apply, apply all in this answer, or refuse; in VS Code the file's name opens the whole change side by side. Questions about files outside the folder show it too, and those about notebook cells show the cell before and after.
- A file that changed while the question was open is asked about again, with the change on its new text.
- The choice is kept for the next chats and after a reload. Commands that write are asked about, but what they will write cannot be shown.

## 1.10.0 — 2026-12-24

- In JupyterLab, the assistant reads, changes and runs notebook cells: on the notebook's own kernel, with the output written in the open notebook, and it reads the result (its pictures too, for models that see).
- Running a cell is always asked first, with the text that will run: once, or "Always run cells of <notebook> in this chat". A cell that changed in between is not run. Stop interrupts the cell.
- Changing a cell follows the working folder's rules. None of this is open in a colleague's shared chat.

## 1.9.0 — 2026-12-24

- A dashboard has versions: its page, its numbers and the code that makes it are kept in git after each answer that changed them, and when a colleague's change arrives. The arrows on the page go through them; "Use this version" brings one back as a new version, so none is lost.
- The versions stay with the person's chats, out of the project's own repository, and are not shared: colleagues get the present one.

## 1.8.6 — 2026-12-24

- Up and down arrows in the message box bring back your earlier messages in this chat, and then what you were writing.

## 1.8.5 — 2026-12-24

- A shared dashboard comes with what builds it (page.html, data.json, build.py), encrypted like the rest: whoever may edit can build it again, and their change to a graph stays when its owner builds the page. Their build.py is still never run by the owner, only shown.
- A link in a dashboard's folder is never followed when it is shared.

## 1.8.4 — 2026-12-24

- Thinking takes less room: its last three lines while it goes on, then one line; a click shows it whole.

## 1.8.3 — 2026-12-24

- A renamed chat's dashboard folder takes its new name, at once or at the next question when an answer is being written.
- In a chat others may write in, the folder's tooltip says that only its owner can allow anything outside the folder.
- A round button goes back to the last message when it is out of sight.
- In JupyterLab, a button at the top opens the chat large, in the main area, and puts it back.
- What is being written, pictures included, is still there after the panel is reloaded.
- A message waiting its turn is read on the panel's full width; its picture count no longer breaks letter by letter.

## 1.8.2 — 2026-12-23

- MaQI in JupyterLab: the empty panel says that questions asked there are recorded, as the chat it replaces said.

## 1.8.1 — 2026-12-23

- MaQI in JupyterLab: the chat shows behind JupyterHub, which forbids opening a person's server in a frame. JupyterLab reads the page and draws it; the rule stays.

## 1.8.0 — 2026-12-23

- MaQI: the same chat inside JupyterLab (`dist/lab.cjs`): the same chats, assistant, sharing and dashboards in both places.
- MaQI: the chats a person had in JupyterLab are listed with the others; opening one copies it here, to read and go on with. The original file is not touched.
- The suggestions and recent chats of an empty panel answer a click again (they did nothing since 1.5.0).
- Conversations are never deleted by the extension any more (they were after 90 days).
- Each model under its vendor's mark, the same as in JupyterLab, in the model menu too.
- MaQI: budget, cost of a turn and model prices are in dollars, as Nebius bills them. The amounts were already dollars; only the € sign was wrong.

## 1.7.1 — 2026-12-23

- MaQI: the status bar is refreshed every 30 seconds. It says when memory is borrowed, when an idle machine stops, and when a key is about to expire. JupyterLab's bar now shows the same.
- MaQI: a machine someone asked to stop says "stopping in N min"; it said "idle".

## 1.7.0 — 2026-12-23

- An answer goes on when its window closes or reloads. The next window takes it up where it is, or finds it finished in the chat. Meanwhile the chat's own rules decide, and what they would put to the person waits for them. Closing the tab stops it, as before (on Linux, so on the hubs).
- Security: only a window holding the editor's own secret can take such an answer up, so no command of the assistant can approve its own requests.
- Messages waiting their turn are kept when the window goes, and sent when the person says so.
- A shared chat follows its colleagues in about a second; it took up to eight.
- The assistant can write in its own run directory, where it is told to put its scripts: its sandbox refused it.
- **All chats** says which are being answered now.
- No sideways scroll bar in the chat.

## 1.6.1 — 2026-12-23

- Security: a home, whoever's, or a whole team folder is never opened to a colleague's assistant as the chat's folder.
- A new tab always goes in the chat's own `dashboard.html`, never in another page, and the assistant keeps the files that build it. When they are missing it writes them again from the page first.
- Questions asked before 1.5.0 show their time too, once it was found in the agent's own log.
- Thinking is shown open. Anything opened or closed in a chat stays so while the answer is being written.

## 1.6.0 — 2026-12-23

- Security: in a colleague's chat, the assistant opens that chat's folder and its dashboard, and nothing else: not the person's other files, not the licensed data, not the web, for commands too. The folder and the permissions cannot be changed there. The kernel enforces it; where it cannot, the assistant does not start.
- Security: a dashboard script changed by a colleague is laid beside the owner's (`build.proposed.txt`) and no longer replaces it.
- In a shared chat, everybody who may edit sees the messages waiting their turn, with who wrote them and when.
- An answer being written in one window shows in the person's other windows too.
- A dashboard's tab is named after its chat, `ds-<chat>`, and follows when the chat is renamed.
- **+** and **All chats** (back in the ⋯ menu) list every chat, whatever its folder: open, archived (no longer in a tab), shared with you.

## 1.5.0 — 2026-12-23

- Each question shows the picture of who asked and when; each answer shows which model wrote it, with a mark of its own, and when it finished. Messages written before this version have no time.
- A message sent while an answer is being written, here or for a colleague in a shared chat, waits its turn and goes by itself. It can be removed while it waits, or sent at once: that stops the current answer. After Stop or an error the waiting messages stay until you send them.

## 1.4.2 — 2026-12-23

- A chat keeps its dashboard when its folder changes, and its assistant is told where it is. A chat without one can take a dashboard you already have, from its Dashboard button.
- Fixed: a shared chat open in two windows showed the same question twice.

## 1.4.1 — 2026-12-23

- A dashboard's page has a reload button at its top right.
- Fixed: renaming a chat before its first question did nothing.

## 1.4.0 — 2026-12-23

- Shared chats are encrypted: only the people picked can read them, dashboard included. They lie in the server's public folder, so anyone on the server can be picked, not only people of one's own team.
- Someone taken out of a chat reads nothing that comes next. Someone who has not opened this version yet can be picked: they read the chat once they have.
- Chats shared before are encrypted at the first start, with the same people, and their readable copies removed. Dashboards that were shared by themselves are no longer shared.

## 1.3.2 — 2026-12-23

- Fixed: a chat with a pasted picture showed empty, and its folder could not be changed (1.3.0, 1.3.1).

## 1.3.1 — 2026-12-23

- One Dashboard button, nothing beside it: it opens the chat's dashboard; a chat that has only a page or an app from before opens that.
- A dashboard named after its folder takes the standard name, dashboard.html.

## 1.3.0 — 2026-12-23

- Two rows at the top instead of four: the chats, then this chat: its folder, its dashboard and who is in it. A click on the folder changes it and what the assistant may do; permissions show only when they are not the usual ones.
- Sharing a chat shares its dashboard: people can read, or edit both. Dashboards are no longer shared by themselves.
- One dashboard per chat, dashboard.html, with as many tabs as needed.
- Before sharing, the panel says how many people of the team could open the file.
- Security: in a shared folder, a colleague could make a write land in another file of the writer.
- A chat's dashboard is drawn from your own data: "Draw basic graphs from my data" is the first suggestion, and what the Dashboard button writes when there is no dashboard yet. No more page of made-up examples.
- In a shared chat, a colleague's question and their assistant's answer show as they are written, a few seconds behind, instead of once finished.

## 1.2.0 — 2026-12-23

- A dashboard's page has the chat's own + and pictures at its top right: share it, see who reads it, change or stop, from the page.
- + opens a list: a new chat, your chats with who is in them, and those shared with you with whose they are. It takes the place of the clock; "All chats" in the ⋯ menu opens the same list.

## 1.1.1 — 2026-12-23

- Who a chat is shared with shows beside your picture: their picture, with a pen if they may write, an eye if they only read. Click one to change or stop.
- In a chat a colleague shared, the pictures are theirs and everyone else's in it. What is shared with you shows as a picture and a name, and leaves the row once open.

## 1.0.0 — 2026-12-23

- A shared chat can be written in too: when you share, tick who may write. One person asks at a time, each with
  their own assistant, account, permissions and budget; every message says who asked.
- Whoever is invited to write is told first that everyone in the chat reads what they ask and what their assistant
  answers. Taking the right back, or ending the sharing, keeps what was said.

## 0.1.55 — 2026-12-23

- + beside your picture shares the whole chat, to read, with people of your Forgejo teams, picked by name. The question before says that everything goes, folded output and what is said later included; while it lasts the chat says "Shared with …". What looks like a key is taken out.
- A colleague reads it as it goes on, and can continue it in a copy of their own.
- No scroll bar in the row of tabs: the mouse wheel moves it.

## 0.1.54 — 2026-12-23

- Share: a dashboard page can be shared, read only, with people of a group that has a folder in ~/shared. They find it under "Shared with you", always in its latest version; only its owner can change it or stop sharing it.

## 0.1.53 — 2026-12-23

- Each chat has its own dashboard, one click away: an HTML page with an index of basic charts (line, bars, scatter, histogram, box, heatmap) on example data, which the assistant replaces with yours. Nothing to start; Streamlit and marimo stay for who asks for them.
- A folder with both a page and an app shows the page.

## 0.1.52 — 2026-12-23

- Each chat has its own working folder and shows that folder's dashboards only. It can be changed at any time: the same chat goes on in the new folder.
- Choosing a folder goes into subfolders, and offers the folder of the open file.
- All chats, whatever their folder, are listed from the ⋯ menu and the clock button.

## 0.1.51 — 2026-12-23

- The files the assistant edited are listed above the question box: a click shows before and now side by side, Undo puts them back, Redo returns. A file you changed since is left alone. What its commands wrote is not covered, and the panel says so.
- The assistant is told which Python to use: the project's own .venv, else the environment chosen in VS Code. Dashboards and rendered pages use the same one.
- It asks for write access the first time instead of failing first; a denied try is no longer shown as an error.
- Each step names its file or command, and an edit shows its lines.
- The ⋯ menu ends with the version and its date; a click opens the changelog.

## 0.1.50 — 2026-12-23

- A working folder per conversation: the assistant edits freely inside it and asks for anything else. A button above the chat, or a right click on a folder, changes it.
- Permissions, per conversation: edit freely, ask first or read only; ask or refuse outside the folder; what you always allowed is listed and can be taken back. Keys, .git, data files, AGENTS.md and CLAUDE.md are always refused.
- The folder's dashboards (Streamlit, marimo) are buttons: start, open, stop. Each is served behind a secret, so other accounts of the machine cannot open it.
- A computation the assistant left running keeps it alive: no pause, and a question before anything stops it.
- MaQI: fast and reasoning are marked as reading images.

## 0.1.49 — 2026-12-16

- The budget meter shows what the proxy enforces: the spend and the cap of your membership in the course the key spends in (the key server now names it).
- A key the meter proves useless is renewed at the next message: when you moved to another course, or when its budget is spent (a cap raised since then applies; otherwise « no credits left » is said plainly, not the proxy's 422).

## 0.1.48 — 2026-12-15

- The school models come back by themselves after an outage: when the key cannot be fetched as the panel opens, it is tried again every 30 s for 10 minutes.
- The credit shows the same small ring as the context counter, yellow from 80 % spent, red when over.

## 0.1.47 — 2026-12-14

- Gateka: its own icon, Gateka's G in a coral speech bubble (schools/gateka-tile.svg), and the same G in one colour in the activity bar (schools/gateka.svg); it carried BulkHours' B. (Gateka only.)

## 0.1.46 — 2026-11-13

- MaQI: the frontier tier (Kimi K3) is gone from the menu, as from MaQI's proxy; reasoning (Kimi K3.1 Pro) scores far higher for less.

## 0.1.45 — 2026-11-13

- MaQI: reasoning is Kimi K3.1 Pro (2.00 / 10.00 per million tokens), the best-scored model Nebius publishes; it was GLM 5.2. The other variants read their menu from their key server, changed the same day.

## 0.1.44 — 2026-11-13

- MaQI: code is GLM 5.3 (1.40 / 4.40 per million tokens), as the MaQI proxy has mapped it since 13 November; 0.1.43 named DeepSeek V4 Pro, which the proxy does not run.

## 0.1.43 — 2026-11-13

- MaQI: the model menu names what the tiers run since Nebius withdrew two models on 13 November: fast is DeepSeek V4.1 Flash (0.30 / 1.20 per million tokens), code is DeepSeek V4 Pro (1.32 / 3.96). The other variants read their menu from their key server and needed no new build.
- A Claude Code session becomes a conversation of the panel with `scripts/import-claude.ts` (see the README).

## 0.1.42 — 2026-11-12

- A session's served pages: a file renders/<name>.url holding an address (a Streamlit or marimo dashboard, a monitoring page) is a link in the panel too. An address on the machine opens in a tab beside the code, through VS Code's way to a local port; another address opens in the browser.

## 0.1.41 — 2026-11-12

- A conversation another tool prepared for the folder (a record with its first request written and never run) opens as its own tab when the panel loads, with a Start button that runs that request as it is. Before, it was one more line in the list, and nothing ran it.

## 0.1.40 — 2026-11-12

- An empty tab lists every conversation recorded for the folder, not only the six most recent.

## 0.1.39 — 2026-11-12

- MaQI's status bar keeps its Wasabi check cache under ~/.local/state/maqi too; nothing of the extension is left in ~/.maqi, which is the platform's. (MaQI only.)

## 0.1.38 — 2026-11-12

- One rule for where state lives: XDG, ~/.local/state/<name> (the variant's `stateName`, gateka by default) - no dot-folder in the home. MaQI moves from ~/.maqi to ~/.local/state/maqi; a variant file still naming `stateDir` is refused at build.
- One rule for every agent's own files: <state>/agents/<agent id>/, which a spec names with ${agentHome} (dsh: DSH_HOME, OpenCode: its XDG folders, another agent: its own variable). Every agent is told GATEKA_STATE_HOME and GATEKA_AGENT_HOME.
- A session's pages: each session has a renders folder (<run directory>/renders/); every .html file there is a link under the panel's tabs, opened in a tab beside the code and shown again when the file changes. The page may use its own files and the usual chart CDNs, and can send nothing anywhere.
- The agent is told the session's rules once: code that only displays or renders results goes in <run directory>/tools/, pages in <run directory>/renders/, product code stays in the project (GATEKA_SESSION_RENDERS names the folder).

## 0.1.37 — 2026-11-12

- Each conversation is a named session. Its name (a slug of its first question, or the one a tool wrote in the record's header) is claimed once with its run directory, <state>/sessions/<name>/, and never changes; renaming a tab changes its title only. The agent is told GATEKA_SESSION_NAME and GATEKA_SESSION_DIR.
- For monitoring pages, each session keeps <state>/sessions/<name>/session.json (name, title, folder, agent, model, state working / waiting / idle, since, last sign of life, tool, questions, updated, record), written whole at turn start, turn end and each minute while it works. No key in it.
- The history lists a project's records by the folder named in their header, wherever they sit: sessions seeded by another tool appear.

## 0.1.36 — 2026-11-12

- Sign-in, the real cause: the link is handed to the browser as written. VS Code's own Uri round trip re-encoded the link inside the link (…signed-in%253FwindowId=5) and the sign-in page refused it; 0.1.34 and 0.1.35 looked in the wrong place. The page now also reads such a link back.
- « Paste a code instead » (and the command « Sign in with a code »): the sign-in page shows a code, you paste it into VS Code - as Claude Code does. No way back to the editor is needed, so it works from any editor or browser.

## 0.1.35 — 2026-11-12

- Sign-in with several VS Code windows open, for good: VS Code hands the way back with ?windowId=N inside its path, which every way of writing it out encoded as %3F; the link is now rebuilt from its parts. (0.1.34 only fixed the "=".)

## 0.1.34 — 2026-11-12

- Sign-in works with several VS Code windows open: the way back to the window (…?windowId=N) is sent as written; percent-encoded, the sign-in page refused it (« Lien de connexion invalide »).

## 0.1.33 — 2026-11-12

- BulkHours and IPSA are two extensions. IPSA (gateka.ipsa): named IPSA, its logo in the extension list and in the activity bar, its blue in the panel, its own commands and settings (ipsa.*). BulkHours (gateka.bulkhours): the B on the logo's teal, commands and settings bulkhours.*. Polytechnique has its own prefix too. The earlier build « bulkhours-ipsa » is replaced by « ipsa ».
- Gateka carries the BulkHours favicon: the white B on its square teal ground, in the extension list and the activity bar (in place of the dotted G).

## 0.1.32 — 2026-11-12

- The IPSA build carries IPSA's logo as its icon in the extension list (schools/ipsa-tile.svg, redrawn as vectors from the school's image). The activity bar keeps the BulkHours mark. (IPSA only.)
- New variant Gateka (gateka.gateka), the reference one: built as the BulkHours variants (same sign-in and key server), with the G of Gateka's dot-matrix wordmark as its mark.

## 0.1.31 — 2026-11-12

- An empty tab presents your recent conversations (the last six: title, when, how many questions); one click reopens one in its tab.
- The IPSA build is named « BulkHours » (panel, menus, extension list), not « BulkHours IPSA ».

## 0.1.30 — 2026-11-12

- A marimo notebook's rendered page in VS Code: on a .py, « Reopen Editor With… › Rendered page (HTML) » shows its page (marimo export html, results only), rendered again at each save - yours or the agent's. The marimo used is the setting « marimo », else the one beside your default Python, else the PATH's. The page may load marimo's own code (jsdelivr) and send nothing anywhere.

## 0.1.29 — 2026-11-12

- A tool's output is folded only when it is long: two short lines or fewer show as they are (an error is read at once), wrapped instead of scrolling sideways; longer ones fold behind their first line and their line count.

## 0.1.28 — 2026-11-12

- You, always in view: your name in the status bar (far left) and your avatar at the end of the panel's tab strip (MaQI: the picture Git and the portal show) both open the platform's links. Variants without links show neither.

## 0.1.27 — 2026-11-12

- The platform's pages one button away: a links icon in the panel header opens the variant's list (MaQI: MaQI, Docs, Directory, Slack, Git, Moodle - the portal menu's entries open to every member). Variants without links show no button.

## 0.1.26 — 2026-11-12

- A dashboard in a tab: « Open a dashboard » (panel menu or command palette) asks the port of the app running on the machine (Streamlit 8501, marimo 2718) and opens it in an editor tab beside the code, behind the same sign-in.
- The chat and the editor are linked: right-click a file in the explorer, or a selection in the editor, « Ask the assistant about this » puts it in the chat box with its lines; a file path the agent writes (`topic_hormuz.py:42`) opens in the editor at that line.

## 0.1.25 — 2026-11-12

- MaQI's status bar in VS Code, as JupyterLab's MaQI bar: your session's RAM and CPU, your Wasabi data rights (buckets readable, datasets, credentials renewal), whether the machine stays on, and the data sent out. Computed by MaQI's own code on the machine (media/platform/maqi-status.py), refreshed every minute; hover an item for the detail. (MaQI only.)

## 0.1.24 — 2026-11-12

- MaQI shows its budget as JupyterHub does: the spend and cap of the project your key belongs to (e.g. res-enterprise, €0 / €200), as MaQI's LiteLLM enforces them, read with your own key.
- In a folder VS Code does not trust yet (Restricted Mode), the extension says it needs a trusted folder instead of disappearing silently.

## 0.1.23 — 2026-11-12

- MaQI runs MaQI's own agent launcher on its servers (/opt/maqi-agent/bin/dsh-acp: its Node, its pinned dsh, its profile and platform rules), with the model chosen in the menu on top. 0.1.22 tried npx, which MaQI hubs do not have. (MaQI only.)

## 0.1.22 — 2026-11-12

- MaQI uses MaQI's own connection, not BulkHours': on a MaQI server the key the platform writes for each person (/run/maqi/keys/<account>/llm.env, renewed every 12 h) is the sign-in; its models (fast, code, reasoning, frontier) and prices are in schools/maqi.json. A renewed key restarts the agent at the next turn, which resumes the conversation. Elsewhere, MaQI says where it works instead of offering a sign-in.
- The agent introduces itself with the variant's name.

## 0.1.21 — 2026-11-12

- Where conversations and the agents' files live is a choice: the variant's config file names its folder (MaQI: ~/.maqi), and the setting "State directory" moves it (absolute or under ~; after a window reload). Without either: ~/.local/state/gateka, as before.

## 0.1.20 — 2026-11-12

- MaQI carries MaQI's own mark, the candlesticks of its portal (maqi.ai.msct.fr): as is on its tile, in one colour in the activity bar. A variant's full-colour logo goes in schools/<id>-tile.svg. (MaQI only; the other variants are unchanged.)

## 0.1.19 — 2026-11-12

- One code, a config file per variant (schools/<id>.json): its title, its command and settings prefix, its mark (schools/<id>.svg) and tile colours. Two variants install side by side without colliding. First new variant: MaQI (gateka.maqi), on trial.

## 0.1.18 — 2026-11-12

- One + only, the panel's own: the tab strip no longer repeats it.
- The tab shown has a pencil to rename its conversation (double-click on the name still works).

## 0.1.17 — 2026-11-12

- Conversations open as tabs at the top of the panel, each with its own agent: a long job keeps working in one tab while you ask something in another. A dot marks a tab that works, a yellow dot one waiting for your answer. Double-click a tab to rename it, × closes it (asking first if it works), + opens a new one. The open tabs come back after a window reload; their agents start only at their next message.
- The model menu changes the tab shown; the other tabs keep the agent and model they run. At most three conversations work at once.

## 0.1.16 — 2026-11-12

- A long conversation reads back again: pictures a tool showed the agent (screenshots it read) are no longer stored in the record — the panel shows them as [image] anyway — and a record is read a piece at a time, so even a very large one opens. A job that read hundreds of screenshots had made a 584 MB record that left the panel empty.

## 0.1.15 — 2026-11-10

- Compacter and Effacer stay clickable during a turn: VS Code asks first, then the turn is stopped cleanly before compacting or clearing.

## 0.1.14 — 2026-11-10

- Compacter works with every agent: the agent's own /compact when it has one (Claude Code), otherwise the extension lets the session go and the next message starts a fresh one handed the conversation condensed.

## 0.1.13 — 2026-11-10

- dsh works with a 128K context window (was 64K): an orchestrating turn no longer runs out of room and stops every reply on « length limit ».

## 0.1.12 — 2026-11-10

- While the agent works, the panel says for how long, its last sign of life, the tool it runs and what the turn has cost so far; the budget is read again every minute during a long turn.

## 0.1.11 — 2026-11-10

- « Redémarrer l'assistant » restarts only BulkHours (its agent and its panel); it used to restart every extension of the window. The conversation goes on at the next message.

## 0.1.10 — 2026-11-10

- Pasted images reach the models that read them: the key server says which (LiteLLM supports_vision; today `fast`, DeepSeek V4.1 Flash), dsh is told, and the menu says « lit les images ».
- Setting `bulkhours.imageModels` replaces the school's list.

## 0.1.9 — 2026-11-10

- Conversation history (🕘 in the panel title): every conversation of the project, titled by its first question, reopens with its memory; « Renommer » names it, and the title shows beside the panel's name.
- « Redémarrer l'extension » and « Mettre à jour l'extension » in the panel's menu; a newer build in the download area is offered once a day.

## 0.1.8 — 2026-11-10

- Conversations are recorded by the extension, whatever agent answered (ACP shape, under `$XDG_STATE_HOME/gateka`, owner-only, pruned after 90 days; ADR-0223): the panel shows the last one again after a window reload.
- The same agent resumes its own session; another agent or model is handed the conversation so far.
- New `${state}` placeholder for agent launches (dsh keeps its files under it).

## 0.1.7 — 2026-11-10

- Money is shown in the school's currency, written the way the student's language writes it: IPSA shows euros (at par with the dollars Nebius bills), others dollars.

## 0.1.6 — 2026-11-10

- The agent's Markdown is rendered: headings, bullet and numbered lists (nested), tables, quotes, rules, italics, strikethrough; still escaped first.

## 0.1.5 — 2026-11-10

- dsh compacts its context earlier, leaving room for the answer: a long turn no longer ends every following reply on « length limit ».
- Compacter appears only for an agent that announces a compact command; dsh does not, and received « /compact » as a plain question.

## 0.1.4 — 2026-11-10

- An agent idle for 15 minutes is paused to free its memory, then resumed with the whole conversation at the next message (ACP session/resume). Only agents that save their sessions are paused (dsh does).
- A key renewal (every 12 h) no longer makes the agent forget the conversation.

## 0.1.3 — 2026-11-10

- The activity bar shows the BulkHours logo (the B with the code chevrons).

## 0.1.2 — 2026-11-10

- A permission request (an agent asking to run a command or edit a file) no longer vanishes when the conversation redraws: the agent waited forever.
- « réfléchit » names the agent in use (Claude Code), not the school model.

## 0.1.1 — 2026-11-10

- MaQI-style panel: budget and context meters, Compact / Clear, « réfléchit », pasted images, one menu for models (with prices) and your own agents, a dictation button.
- The menu shows the school models right after a window reload.

## 0.1.0 — 2026-11-09

First release, for IPSA and Polytechnique.

- Chat panel that runs an agent through the Agent Client Protocol (the
  DeepSeek harness by default) inside the student's workspace.
- Sign-in with BulkHours; models paid from the school's credits through a
  short-lived LiteLLM key, renewed automatically.
- The agent asks before writing a file; edits to open files can be undone.
- Model choice in the panel; English and French.
