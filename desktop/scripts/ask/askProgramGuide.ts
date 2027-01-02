/** What stands before the guide of the Python desk for somebody who runs a program of their own from the command line. Every command in it runs in askGuide.test.ts, in this order, in one folder. */
export const PROGRAM_HEAD = `# A Python program for photos, run by Creative Gates

You write a Python file, and the command runs it on this Mac: with numpy, OpenCV, Pillow, psd-tools and SciPy, and with our package \`cg\`, which reaches the app's own tools for cutting out, light, color, shadows, clearing, words and layered files. No model is asked, nothing leaves the Mac, and it costs nothing. The program is locked in: it has no network, and it sees only the photos it was given and its own folder. The photos never change.

1. Look first: \`npm --silent run ask -- python --in photos/mug.jpg --out out/mug\`
   It writes each photo with a ruler in its own pixels, and says how large it is, where its thing stands and what color its edge has. Open that picture: a place in your program is a place on that ruler. A folder after \`--in\` gives every photo in it, iPhone photos (HEIC) too, and layered files (.psd, .psb), each with its layers as a list; and the files beside them, such as a price list (CSV or Excel), a logo (SVG too) or a font. From then on \`out/mug\` knows them, and \`--in\` may be left out.
2. Write \`program.py\` by the guide below, and run it: \`npm --silent run ask -- python --run program.py --out out/mug\`
   Of each stage it tells what was printed, where its views lie, and where a small picture of what it left lies. An error names the stage, the line of your file and the reason, with the help of the function that was called wrongly. After \`cg.finish\` the files lie in \`out/mug\`, code measures what it can, and it names views of the places that count.
3. Look closer without a stage for it: \`npm --silent run ask -- python --show mug.jpg --at 80,45,160,140 --zoom 4 --out out/mug\`
   After \`--show\` comes a file (a photo or a result) or something in memory after the last run, as Python says it, such as \`cut.mask\`; what is no picture is printed, such as \`cut.box\`. \`--at\` takes a place off the ruler of your own picture, and may be said several times for a view of each: a rim is judged at \`--zoom 4\`, not in the whole. \`--over MASK\` lays a mask over it in pink with its rim in light blue, \`--beside OTHER\` shows the same place of a second picture to the right of it, which helps where the thing kept its place.
4. Mend the program and run the same command again into the same folder. Only the first stage that changed runs, and those after it. The new result takes the place of the last one in \`out/mug\`; every earlier one stays in \`out/mug/.ask/python/tries\`. One command at a time works in a folder; another one is told to wait.

The command ends with 0 when nothing was found against the result, with 2 when code found something or the program stopped, with 1 when it could not run. Code misses faults that eyes see: open the views, and closer ones of your own, before you call a picture right, and tell the person what is not right yet.

# The guide`;
