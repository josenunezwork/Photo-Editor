# The image engine: bigger changes in Ask

Ask makes most changes by itself, on your computer. Some it cannot: putting a slice of lemon on a saucer, taking a
person out of a busy scene, printing your logo on a curved bottle. For those there is the **image engine**. It is a
helper that runs on your computer and plans the change with an online AI service. It is off until you turn it on, and it
can cost money.

If Ask can do what you want, you do not need this page. See [Ask](ask.md).

One thing the engine does not do yet: **draw more picture around the photo.** Ask makes the photo larger by itself and
fills the new space with the colors of its edge. See also
[More room around the photo](transform-and-crop.md#more-room-around-the-photo).

## One picture by Google

With a key from Google there is a quick way for what is not in the photo yet: "take the spoon off the table", "put a
sleeping cat on the sofa", "make her dress blue", "change the background to a beach", "place the mug in a kitchen scene".

1. Say it in Ask. A card says what goes to Google: your whole photo and your words. Nothing has left your computer yet.
2. If you marked a place, the card also says what your mark does. **Only this part** sends just the part around it.
3. Press **Send with photo**. The picture is there in about 15 seconds and costs about 6 cents. Only what Google changed
   is laid into your photo; the rest stays your photo, at its full size. A new scene changes all of it, and Ask says so.
   Google's picture is smaller than most photos, so a new color or new light keeps your photo's own fine detail; only
   what is really new, such as the cat, is a little softer.
4. Press **Keep**, or say the next thing, such as "now the crumbs too". That keeps this picture first. **Undo** takes
   back one at a time. Keep it before you open another photo: a picture that still waits is not saved.

Until the bill is in, 56 cents are set aside for a picture. If nothing usable comes back, Ask says so and stops. It never
sends again by itself.

## The longer way, by a planner

For several wishes at once, for your own logo or a second photo, or without a key from Google, an AI model plans the
change step by step. **Let the planner work on it instead** on the card above leads here, too.

1. Say what you want in Ask. If it needs the engine, Ask says so and shows a card. Nothing has left your computer yet.
2. If you like, mark where the change should go with **Point** or **Brush**, and add pictures under **Reference
   photos**, such as your logo.
3. Read who gets what and the most it can cost. Turn off **Let the image service edit this photo** if you want no
   picture made by a paid service.
4. Choose how to send:
   - **Send with photo** sends your words and small pictures of your photo, so the service can see it.
   - **Send only words to the planner** sends your words and the names, places and colors of the things in the photo,
     but no picture. An image service that is turned on still gets the photo.
5. Wait a few minutes. Do not change this photo meanwhile, or the result no longer fits it. **Stop** ends the request.
6. The result appears over your photo. Hold **Before** to see the original. **Keep** adds the result as a layer that
   **Undo** takes back. **Try Again** asks for another, which can cost again. **Discard** throws it away.

To correct a result, type what is wrong under **Direction for this request** and press **Send**. The engine also checks
its own results and says so ("Ready to keep"), but it can be wrong: look closely at small print, edges and logos.

A picture you paid for is shown even when a check is not sure about it. A sentence under the photo then says what to look
at, such as **The new part may not line up with your photo. Look closely.** You decide: **Keep**, **Try Again** or
**Refine…**. A version made on your computer, if there is one, stays beside it, and nothing more is sent until you ask.

**Undo** and **Refine This Result** stand in Ask after you keep a result.

## What leaves your computer, and what it costs

| Who | Gets | Costs |
| --- | --- | --- |
| The planner, an AI model that works out the steps | Your words, the size of the photo, names and places of things in it; pictures only if you sent them | Up to $1.50 for a request, unless you change it |
| The image service, only when turned on | Your photo or parts of it, reference pictures you ticked, and an instruction based on your words | Up to $2.00 for a request, about $0.50 when you marked an area. One picture by Google is about 6 cents |

- The card names the companies before you send. **What leaves this device** has the whole list.
- The amounts are limits, not prices. Most requests cost less, and your provider's bill counts.
- **Spending limits…** in the engine's window holds two more limits, one for the session and one for the last 24 hours.
- **Preferences ▸ Allow paid images** turns the image service off for good.
- The engine itself, the cut-outs and the checks run on your computer.

## Put a logo or a graphic on a product

Add the graphic under **Reference photos** and say where it goes. It is placed on your computer, and nothing about it is
sent. If you tick it for the image service, the service prints it onto the surface instead, which looks better on curved
or shaded products. A print that does not match your graphic is thrown away and tried once more; both tries cost money.

## The same change on many photos

After you keep a result, **Do the Same to Other Photos** saves the way it was made and tries it on more photos: up to
500 PNG, JPEG or WebP files, each at most 2 megapixels and 32 MB. You see one trial photo first and press **Continue
With This Method** only when it is right. The results are new PNG files in a folder you choose; your originals are never
changed. One spending limit covers the whole set. If the photo set record is full, in use by another engine, or damaged,
the panel says so; for a damaged record, **Start a New Record…** moves the old file aside unchanged so you can go on.

For the usual background, size and logo of a catalog, a [project](project-hub.md#give-every-photo-the-same-look) or
[a saved look on a folder](saved-look-cli.md) is faster and costs nothing.

## Turn it on

**In the desktop app for Mac**, open **Ask ▸ More Options ▸ Image Engine…** and press **Turn On Image Engine**.

**In a browser**, the engine works with a copy of the app that you run yourself, built with the model features. The
public website and the shared [workspace](hosted-access.md) do not have it. You need the project's files with
`npm install` done, a container program such as Docker, and a key from OpenAI or Google.

1. Build the closed box the engine works in. It has no network and cannot see your files:

   ```sh
   docker build --tag gimpshop/general-image-worker:1 runtime/general-image-worker
   ```

2. Start the app:

   ```sh
   VITE_AGENTIC_BUILD=true npm run dev -- --host 127.0.0.1
   ```

3. In a second terminal, where `OPENAI_API_KEY` or `GEMINI_API_KEY` is already set, say once who plans (`openai` or
   `gemini`), and start:

   ```sh
   npm run engine -- --save-settings --planner-provider openai
   npm run engine
   ```

4. Open the link it prints. The page is now connected; connecting sends nothing.

Let your shell or password manager set the key. Never type a key into a command, a project or the page. Without a key
you can use a program you are signed in to: `codex-cli`, `claude-cli` or `agy-cli` as the planner.

<details>
<summary>On a Mac without Docker: Colima</summary>

```sh
colima start gimpshop-image-agent --cpu 4 --memory 4 --disk 20 --mount none --activate=false --port-forwarder none
docker --host "unix://$HOME/.colima/gimpshop-image-agent/docker.sock" build --tag gimpshop/general-image-worker:1 runtime/general-image-worker
npm run engine -- --save-settings --docker-socket "$HOME/.colima/gimpshop-image-agent/docker.sock"
```

</details>

| Command | What it does |
| --- | --- |
| `npm run engine:doctor` | Checks everything a start needs and says how to fix what is missing |
| `npm run engine -- --save-settings …` | Changes only the settings you name; `--unset NAME` removes one. They are in `~/.config/gimpshop/engine.json`, with the version before beside it |
| `npm run engine -- --help` | Lists the settings, such as `--image-provider` (`openai`, `gemini` or `none`), `--image-cost-micros`, the most one picture may cost ($1 is 1000000), and `--origin`, for an app at another address |
| `npm run engine:setup-fill` | Adds a model that fills gaps on your computer. It downloads about 350 MB; `-- --dry-run` only tells you what |
| `npm run engine -- --smoke` | Tests the engine without a key, without Docker and without sending anything |
| `Ctrl+C` in the Terminal window where it runs, or closing that window | Stops the engine. If it has asked for a picture, it first waits up to 2 minutes for the price, and a new engine can start only after that. When the window offers it, a second `Ctrl+C` ends it at once |

## When something is not right

| What you see | What to do |
| --- | --- |
| **Image Engine off**, or the connection was lost | Start it again and open the new link. Your photo is unchanged |
| **Image Engine needs a fix** or **needs a sign-in** | The window shows the command to run. `npm run engine:doctor` says more |
| The engine is a different version from the page | Restart it, then open its new link |
| **Send** is gray | A line above it says why, for example a limit that is lower than one picture costs |
| A request failed | The reason is in the panel. **Try Again** uses the same photo and choices, and can cost again |
| **The image service sent no usable picture** | It was empty, broken or of the wrong size, and it may still have cost money. You see the version made on your computer instead |
| **Keep** is gray | A check failed or the photo changed in the meantime. Discard and ask again |

Closing the browser tab forgets the connection. A result you did not keep is lost then, too.
