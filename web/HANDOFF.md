# Hosting Rep365 on Vercel

This folder is a test version of Rep365 that does everything in the browser. The phone reads the videos, counts the reps and writes a Full HD reel. Vercel only delivers the page, so there is no server, database, API key or environment variable to set up.

**Goal:** get a public link, open it on real phones, and find out whether they are fast and accurate enough to build the full version this way.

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

1. Open the short address in a private window. You should see "Can your phone do it all?" and no Vercel login. If a login appears, look under Settings > Deployment Protection.
2. Check that the security header arrives:

       curl -sI https://YOUR-ADDRESS/ | grep -i content-security-policy

   It should print a line that contains `connect-src 'self'`. This rule stops the page from contacting any other site. **Don't remove it.** Google's pose library tries to send usage reports, and this is what blocks them.

## 3. Test it on phones

Use Chrome on Android and Safari on iPhone if you can. The first visit downloads about 20 MB, so use Wi-Fi.

1. Tap **Choose videos** and pick one to three real push-up videos.
2. Compare each count with the real number before correcting it with − or +.
3. Tap **Make reel**. Keep the page open and the screen on.
4. Play the reel, then save it to the phone.
5. Tap **Copy results** and post them on the pull request, with the phone model and the real counts.

Worth noting too: whether the phone got hot, whether the page reloaded by itself, and how a long or 4K video went.

**A good result:** counts as close as the desktop app's, a 30-second reel in a minute or two, and no crashes.

## What is known so far

Tested on a Linux laptop only. **Not tested: any real phone, Safari, or a real Vercel deployment.**

| Check | Result |
| --- | --- |
| Three real clips (20, 20 and 24 reps) | 20, 20 and 24 counted |
| 30-second vertical reel in Chrome | Made in about 17 seconds, 35 MB |
| Firefox | Counted a 6-second clip and made a reel |
| Ported logic against the Python version | 4,447 comparisons, no differences |
| Clean install and build | Works |

Only part of the desktop app is here: one counter (Dark Glass), vertical or landscape, 30 to 60 seconds, and rep sounds. The other nine counters, colours, titles, drag to reorder, the date prompt, original audio and keeping a reel after a refresh come later, if phones pass this test.

## If something goes wrong

| Problem | What to do |
| --- | --- |
| The build mentions Python or Flask, or can't find `package.json` | Root Directory isn't `web`. Change it under Settings > Build and Deployment, then redeploy. |
| "Pose model download failed" | The build fetches the model from Google. Redeploy. |
| "Pose model does not match its checksum" | Google's file has changed. Don't skip the check. Review the new file, then update the address and checksum in `build.mjs`. |
| The page asks for a Vercel login | Use the short address, or look under Settings > Deployment Protection. |
| "Video tools only work on a secure (https) address" | Open the `https://` address. |
| "This browser can't read or write video" | Update the browser, or try current Chrome or Safari. |
| Counting finds 0 or stops | Add `?cpu` to the address to avoid the graphics chip, try again and post both results. |
| "This browser can't write Full HD video" | That phone can't make the reel. Post the results, because that is what this test is for. |

To go back to an earlier version, open Deployments and promote an older one. To take the site down, delete the project in its settings. Neither touches anyone's videos, because the site never has them.

## Privacy and licences

- Videos are read and written on the phone. Nothing is uploaded. Vercel still sees normal web traffic, such as IP addresses.
- The site is public, and asks search engines not to list it.
- The build puts the library and font licences in `licences.txt`, linked at the bottom of the page. Keep that link. The AAC encoder contains FFmpeg code.
