# ADR draft — A photo that lacks light is told by its brightest part, and one that is dark on purpose stays

Decided by the lane that built it, 1 January 2027. It changes what `fixLight(photo)` does in Ask's kit and `cg.relight(photo)` at the Python desk when nobody says how light.

**Why.** The middle of all pixels was brought to a middle gray. A product on pale ground has its middle far above that, so a dark photo of it stayed dark. A black bag on black has it near nothing, so it turned gray. Both were called fine.

**Now.**
- The brightest half hundredth of the photo tells whether light is missing. In good photos it is near white whatever stands there. Below that the whole photo gets the same times more light, as a longer exposure gives it, and what comes near to white runs out softly.
- Dark on purpose, and left as it is to the byte: only where a real light is in the picture beside deep black, as a lit thing before black or a night with lamps. A photo that is dark all over lacks light.
- Where the pixels cannot tell how much light is missing, the smaller step is taken, which is the old one (the middle toward a middle gray): strong blue light, which may be the night; a black ground; a cut-out in some light; a gray ground with something much lighter on it. A scene goes between both steps.
- A clean photo gets up to 24 times its light, a grainy one 6. What is still dark then says so, and at the desk `.ok` is False.
- Only a ground with next to no color counts as gray, judged by its color for its light. Nobody can tell gray paper from white paper in bad light, so the words say what was taken for what, and ask for a place that is white in truth.
- A place named as white gets lighter as before, by no more than twice, and where it is still gray then, the words say so. Where it is the lightest in a dark photo it is taken at its word, and all of the photo gets lighter until it is white.

- A place that a person named as white loses all of the lamp's tint, not nine tenths of it: a cream ground that was named comes out white, and the rest turns as much bluer. Without a named white no tint is touched, and at the desk `.why` says that a warm or cold light was left on purpose, for it can be the evening, a candle or the thing's own color.
- A ground counts as deep in color only when the palest thing before it has not the same tint: else a warm lamp made it look so, and it gets the light that it lacks.

**What is given up.** A dark gray studio ground with a dark thing on it that shines nowhere gets pale; the words say so. A black thing with a light rim in a third of its light is taken for dark on purpose. Both are helped by saying how light.

**A tool that broke off** no longer says only "The tool failed.": a cell hears what to change in its call, or that the fault is the app's own. The cause stands in the record without the folders of a person.
