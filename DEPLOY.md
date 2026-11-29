# Putting this site online (VS Code only, no terminal)

This takes about 10 minutes and needs no commands. You only need **VS Code** and a free
**GitHub account**. After this, the site lives at a link like
`https://your-username.github.io/text-tone-tax/`.

## 1. Open the folder in VS Code

1. Unzip `modulation-portfolio.zip` somewhere you'll keep it (e.g. Documents).
2. In VS Code: **File → Open Folder…** → choose the `modulation-portfolio` folder.

## 2. Publish it to GitHub

1. Click the **Source Control** icon in the left sidebar (the branching-lines icon).
   - If it says Git isn't installed, click the **Download Git** link it shows, install
     with the default options, then restart VS Code.
2. Click **Publish to GitHub**.
3. If asked, click **Allow** and sign in to GitHub in the browser window that opens.
4. At the top of VS Code, pick a repository name (e.g. `text-tone-tax`) and choose
   **Publish to GitHub public repository**. (Free GitHub Pages needs a public repo.)
5. If it asks which files to include, keep **all** of them checked and click **OK**.
6. Wait for the "Successfully published" message. Click **Open on GitHub**.

## 3. Turn on GitHub Pages (on the GitHub website)

1. On your repository's page, click **Settings** (top row of tabs).
2. In the left menu, click **Pages**.
3. Under **Build and deployment → Source**, choose **GitHub Actions**.
   That's all; there's nothing else to fill in.

## 4. Get your link

1. Click the **Actions** tab at the top of the repository.
2. Click **Deploy to GitHub Pages** in the left list, then **Run workflow → Run workflow**.
   (An earlier run may show a red X: it ran before Pages was turned on. That's expected.)
   Wait for the green check mark (1–2 minutes).
3. Go back to **Settings → Pages**. Your link is shown at the top ("Your site is live at…").

Open the link, click **Try it**, wait for the speech model to load (only slow the first
time), allow the microphone, and say something.

## Making changes later

Edit files in VS Code, then in **Source Control**: type a short message in the box,
click **Commit** (choose **Yes** if asked to stage all changes), then **Sync Changes**.
The site updates automatically about a minute later.

## Previewing on your own computer (optional)

1. In VS Code's **Extensions** panel, install **Live Server** (by Ritwick Dey).
2. Open `visual/real_voice_typography.html`, right-click inside it, choose
   **Open with Live Server**.

## If something goes wrong

- **Red X on the Actions tab:** make sure step 3 is set to **GitHub Actions**, then on the
  Actions tab open the failed run and click **Re-run jobs**.
- **Stuck on "Loading speech model":** the network may block huggingface.co or
  cdn.jsdelivr.net (common on school/office Wi-Fi). Try another network.
- **No microphone prompt:** the site must be opened through the `https://` link, not by
  double-clicking the HTML file.
