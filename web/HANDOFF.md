# Hosting Rep365 on Vercel

This folder is Rep365 running entirely in the browser. The phone reads the videos, counts the reps and writes a Full HD reel. Vercel only delivers the page, so there is no server, database, API key or environment variable to set up.

**Goal:** get a public link that works on phones, then check it on a few real ones.

## 1. Put it online

Do this after the pull request is merged into `main`. You need to own the GitHub repository.

1. Sign in at https://vercel.com with GitHub. The free Hobby plan is enough, but Vercel's terms allow it for personal, non-commercial use only.
2. Open https://vercel.com/new and import `TheOslo/rep365`. If it isn't listed, choose the option to adjust the GitHub app's permissions and allow this repository.
3. **Set Root Directory to `web`.** This is the one setting that must be changed. With the repository root, Vercel finds the Python app instead, and that can't run there.
4. Leave the rest as it is. `vercel.json` and `package.json` already set these:

   | Setting | Value |
   | --- | --- |
   | Framework preset | Other |
   | Build command | `npm run build` |
   | Output directory | `dist` |
   | Node.js version | 26.x |
   | Environment variables | none |

5. Press **Deploy**.
6. Copy the short address under **Domains** on the project page, such as `rep365.vercel.app`. Don't share the long addresses with random letters. Vercel protects those with a login by default.

From then on, every push to `main` updates the site.

### Without the GitHub connection

From a copy of the repository, with Node 26 installed:

    cd web
    npx vercel login
    npx vercel --prod

Keep `./` as the code folder, because you are already inside `web`, and keep the suggested build settings. Run the last command again to publish changes.

## 2. Check the site

1. Open the short address in a private window. You should see "Turn push-ups into a reel" and no Vercel login. If a login appears, look under Settings > Deployment Protection.
2. Check that the security header arrives:

       curl -sI https://YOUR-ADDRESS/ | grep -i content-security-policy

   It should print a line that contains `connect-src 'self'`. This rule stops the page from contacting any other site. **Don't remove it.** Google's pose library tries to send usage reports, and this is what blocks them.

## 3. Test it on phones

Use Chrome on Android and Safari on iPhone if you can. The first visit downloads about 20 MB, so use Wi-Fi.

1. Tap **Add videos** and pick one to three real push-up videos. Clips from another day are asked about first.
2. Compare each count with the real number before correcting it. Tap a set to watch its reps.
3. Confirm the sets, pick a look, then tap **Make reel**. Keep the page open and the screen on.
4. Play the reel, then save it to the phone.
5. Refresh the page. The sets and the reel should still be there.
6. Tap the **i** at the top, open "Something wrong with a count or a reel?", tap **Copy the details** and post them on the pull request, with the phone model and the real counts.

Worth noting too: whether the phone got hot, whether the page reloaded by itself, and how a long or 4K video went.

**A good result:** counts as close as the desktop app's, a 30-second reel in a minute or two, and no crashes.

## What is known so far

| Check | Result |
| --- | --- |
| An Android phone with Chrome, earlier test page | Counted 20 of 20 twice and 3 of 24 once, in 26 to 39 seconds each. The miss has since been fixed, but not yet tried on that phone. |
| Real clips of 20 and 24 reps, laptop Chrome | 20 and 24 counted |
| 30-second vertical reel with all sound, laptop Chrome | Made in about 17 seconds, 36 MB |
| Firefox on the laptop | Counted a 4-second clip and made a reel with sound |
| All ten counters against the Python versions | At most 1.7% of pixels differ visibly |
| Original audio against the Python version | Highlights the same, timelapse close |
| Refresh, two open tabs, cancel, undo, drag, unreadable files | Work |

**Not tested: this full version on a real phone, Safari or iPhone, and HDR footage.** Older Safari versions can't read a clip's own sound in the page. The app then says so, and everything else should still work.

## If something goes wrong

| Problem | What to do |
| --- | --- |
| The build mentions Python or Flask, or can't find `package.json` | Root Directory isn't `web`. Change it under Settings > Build and Deployment, then redeploy. |
| "Pose model download failed" | The build fetches the model from Google. Redeploy. |
| "Pose model does not match its checksum" | Google's file has changed. Don't skip the check. Review the new file, then update the address and checksum in `build.mjs`. |
| The page asks for a Vercel login | Use the short address, or look under Settings > Deployment Protection. |
| "Video tools only work on a secure (https) address" | Open the `https://` address. |
| "This browser can't read or write video" | Update the browser, or try current Chrome or Safari. |
| "One reload needed" | The browser switched its graphics off after a crash. Reload. If it comes back, close the browser completely and open it again. The sets are kept. |
| "Open in another tab" | Only one tab works at a time, so two can't overwrite each other. Press **Use it here**. |
| "There isn't enough free space" | The phone is nearly full. The reel still works, but save it before closing the page. |
| Counting finds 0 or stops | Add `?cpu` to the address to avoid the graphics chip, try again and post both results. |
| "This browser can't write Full HD video" | That phone can't make the reel. Post the details from the **i** button. |

To go back to an earlier version, open Deployments and promote an older one. To take the site down, delete the project in its settings. Neither touches anyone's videos, because the site never has them. Taking the address down does mean people can no longer open reels saved in their browser, so warn them to download theirs first.

## Privacy and licences

- Videos are read and written on the phone. Nothing is uploaded. Copies stay in that browser's storage until **New reel** is pressed or the browser's site data is cleared, so mind shared devices. Vercel still sees normal web traffic, such as IP addresses.
- The site is public, and asks search engines not to list it.
- The build puts the library and font licences in `licences.txt`, linked from the **i** button. Keep that link. The AAC encoder contains FFmpeg code.
