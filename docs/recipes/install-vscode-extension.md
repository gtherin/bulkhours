# Install the BulkHours extension in VS Code

The extension adds an assistant panel to VS Code: it reads your project, answers
questions about it, and asks before it changes a file. The models are paid from
your school's credits, so you have no key to buy or type.

It is not on the Marketplace yet: you install a `.vsix` file. Ten minutes, once.

## 1. What you need

| | |
|---|---|
| An editor | [Visual Studio Code](https://code.visualstudio.com/download) 1.95 or later (`code --version`). The same file installs in [VSCodium](https://vscodium.com/) and [Cursor](https://cursor.com/), and the sign-in recognises them |
| Node.js | [Node.js](https://nodejs.org/en/download) 24.9 or later (`node --version`); the assistant is started with `npx` |
| An account | on [bulkhours.fr](https://bulkhours.fr), enrolled in a course that gives credits |

On macOS, if the `code` command is unknown: in VS Code press `F1` and run
**Shell Command: Install 'code' command in PATH**.

## 2. Pick your school's build

Each school has its own build, with its name and colours. Take yours:

| School | File |
|---|---|
| BulkHours | <https://bulkhours.fr/bkfpage/vscode/bulkhours.vsix> |
| IPSA | <https://bulkhours.fr/bkfpage/vscode/ipsa.vsix> |
| Polytechnique | <https://bulkhours.fr/bkfpage/vscode/polytechnique.vsix> |
| Gateka | <https://bulkhours.fr/bkfpage/vscode/gateka.vsix> |
| MaQI | <https://bulkhours.fr/bkfpage/vscode/maqi.vsix> (for the MaQI hub, see step 5) |

These links always give the latest version.

## 3. Install it

Install it **where your code is**. If you work on a remote machine (Remote - SSH,
WSL, a JupyterHub), open that remote window first and use its terminal: the
assistant runs beside your files, not on your laptop.

In a terminal of that VS Code window (replace `bulkhours` with your school's file):

```bash
curl -LO https://bulkhours.fr/bkfpage/vscode/bulkhours.vsix
code --install-extension bulkhours.vsix
```

On Windows PowerShell, write `curl.exe` instead of `curl`.

Without a terminal: download the file, open the Extensions view (`Ctrl+Shift+X`),
click `…` at the top of the view, then **Install from VSIX…** and choose the file.

## 4. Sign in

1. Click your school's icon in the bar on the left: the **Assistant** panel opens.
2. Click **Sign in**. Your browser opens bulkhours.fr; log in with your
   BulkHours account, and VS Code takes over again.
3. Ask a question. The file open in the editor is attached to it.

If the browser cannot hand back to VS Code (a remote window, a locked-down
machine): press `F1`, run **Sign in with a code**, copy the code the page shows
and paste it into VS Code.

## 5. MaQI hub

On the MaQI hub there is no sign-in: the extension reads the key the hub gives
your account. Install the MaQI file from the hub's VS Code window and open the panel.

## 6. Updates

Once a day the extension checks for a newer build and offers it. To update now:
`F1`, then **Update the extension**.

## 7. If it does not work

| You see | Do this |
|---|---|
| `code: command not found` | Use **Install from VSIX…** (step 3), or add `code` to the PATH (step 1) |
| The panel says `could not start "npx"` | Install Node.js 24.9 or later, then `F1` → **Restart the assistant** |
| You are asked to sign in again | The sign-in expired: click **Sign in** |
| No credits left | Your budget for the period is used up, or you are not enrolled in a course that gives credits: ask your teacher |
| The panel is missing after installing in a remote window | The extension was installed on your laptop: repeat step 3 in the remote window's terminal |

To remove it: Extensions view, right-click the extension, **Uninstall**.
