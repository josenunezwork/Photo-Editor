# ADR draft — A photo that lacks light is told by its brightest part, and one that is dark on purpose stays

Decided by the lane that built it, 1 January 2027. It changes what `fixLight(photo)` does in Ask's kit and `cg.relight(photo)` at the Python desk when nobody says how light.

**Why.** The middle of all pixels was brought to a middle gray. A product on pale ground has its middle far above that, so a dark photo of it stayed dark. A black bag on black has it near nothing, so it turned gray. Both were called fine.

**Now.**
- The brightest half hundredth of the photo tells whether light is missing. In good photos it is near white whatever stands there. Below that the whole photo gets the same times more light, as a longer exposure gives it, and what comes near to white runs out softly.
- Dark on purpose, and left as it is to the byte: a plain black ground before which something shines, a night with lamps or in blue, a silhouette before a bright sky, a black thing that was cut out.
- A clean photo gets up to 24 times its light, a grainy one 6. What is still dark then says so, and at the desk `.ok` is False.
- Where nothing is lighter than the ground, and that is as gray as studio paper, nobody can tell gray paper from white paper in bad light. It stays, and the words ask for a place that is white in truth.
- A place named as white gets lighter as before, by no more than twice, and where it is still gray then, the words say so. Where it is the lightest in a dark photo it is taken at its word, and all of the photo gets lighter until it is white.

**What is given up.** A dark gray studio ground with a dark thing on it that shines nowhere gets paler. A pale thing on black in too little light stays dark. Both are helped by saying how light.

**A tool that broke off** no longer says only "The tool failed.": a cell hears what to change in its call, or that the fault is the app's own. The cause stands in the record without the folders of a person.
