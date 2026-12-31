# ADR 2294 — Front 4 is attacked in the real box, and each attack must be refused for its own reason

Decided by the lead, 31 December 2026: a review had found that no attack tried the new front, and made these a condition for landing it, even with Ask off.

**What may now happen.** The attack suite (`desktop/scripts/codeBoxAttacks/`) runs programs of front 4 in the real box, beside those of front 3. They try its names and what
those give back, files under the box's own names, a forged plan and a forged recipe, the deep library, time and memory, and the start of a program.

**What counts as held.**
- Each way of an attack is tried by itself and must be refused for its own named reason. Any other reason counts as through.
- This came from a red run. One attack ended at a refusal of the kit before it reached the door that it was meant for. Nothing had got through, and nothing had been
  tried either.
- Files outside the folder are asked of the host directly, behind the kit.

**What still may not happen.**
- An attack that ends early may not be read as held.
- A new way for a file or a name out of the box does not land without an attack on it.

**What was measured.** 149 of 149 attacks are held, 66 of them on front 4. The red run also showed a fault that hit honest programs: a badly shaped name in `kept('…')`, even in
a comment, ended a whole program before its first line. That is mended.

**Not proven.** That there is no other way out. The attacks are those that two reviews and one lane thought of.
