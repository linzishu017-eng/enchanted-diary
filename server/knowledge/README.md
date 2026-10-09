# The keeper's knowledge base

The diary answers questions about its keeper (you) **only** from the files in this folder. If an answer is not written here, the diary says the page is sealed instead of guessing.

This folder is intentionally empty of facts. Add your own information when you are ready.

## How to add information

1. Create a Markdown (`.md`) or plain-text (`.txt`) file in this folder, or in a subfolder. Copy `_template.md` to start.
2. Use headings to group related facts. Each heading section becomes one "memory" the diary can look up and cite.
3. Write plain statements of fact, in English, Chinese, or both. The diary can answer in either language.
4. Commit the file to `main`. Render redeploys the API, and the diary knows the new facts from then on.

On GitHub you can do all of this in the browser with **Add file → Create new file** inside `server/knowledge/`.

## What gets loaded

- Every `.md` and `.txt` file here and in subfolders.
- Not this `README.md`, and not files or folders whose names start with `_` or `.` (use that for drafts and templates).
- `<!-- HTML comments -->` are ignored, so you can leave notes to yourself.

## Writing tips

- One topic per heading: `## Education`, `## Projects › Tidewatch`, `## 爱好`.
- Write what you want visitors to know, nothing more. Everything here may be quoted to anyone who visits the diary.
- Opinions count as facts here: if you want the diary to share your view on something, write it down, for example "I think tabs are better than spaces."
- Keep each section short and specific. The diary quotes the exact words it relies on, and a reply is rejected if the quote cannot be found.
- `/api/health` reports how many memories were loaded (`knowledge`).

Point `KNOWLEDGE_DIR` at another folder to load the knowledge base from somewhere else.
