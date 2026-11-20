# BRAINLESS: Voice memo script (levels 1 to 4)

The PI's voice memos (ART_AUDIO section 5). A middle-aged research scientist, warm and dryly funny, clearly fond of the organism, speaking quietly late at night into a handheld recorder. Each line has an id in square brackets; the level JSON files in `src/data/levels/` point at these ids. Briefs run 45 to 75 seconds at about 150 words a minute (about 115 to 185 words). Reactions are short. Stage directions in parentheses are not spoken.

Facts are checked against `docs/SCIENCE_NOTES.md` and the level cards. Where a number is only approximate, the line says "about".

Status: draft 2, revised once after the critic pass (first pass `qa/results/vo-check-r1.json`, recheck `qa/results/vo-check.json`): the Tokyo numbers now read as spoken numbers, and an accented word that text-to-speech can stumble on is gone. Not yet recorded: the ElevenLabs voice is still to be designed.

---

## Level 1: First Contact

### [L1-BRIEF] Brief (about 55 seconds)
(click) Memo, Tuesday, late. Welcome to the lab. Your first colleague is in the dish under the lamp, and right now it looks like a flake of dried orange peel. That is a sclerotium. It is not dead. It is waiting.

This is Physarum polycephalum. One cell. Countless nuclei, no brain, no nerves, and frankly better manners than most of the department. Give it a few drops of water with the pipette and it will wake, spread out in a yellow fan, and go looking for food.

There are five oat flakes on the agar. Watch what it does once it finds them. The fan breaks up into tubes, and the cytoplasm sloshes back and forth through them, a little rhythm about every two minutes. Busy tubes get thicker. Idle ones fade away.

Your job tonight is simple. Wake it up, and let it join all five oats into one network. Then sit back and admire a creature that plans without thinking. I do it most nights. (click)

### [L1-MATCHED] Results: matched
All five oats, one network. It is alive, it is fed, and it has already started tidying up after itself. Nicely done.

### [L1-BEAT] Results: beat it
Fast, and lean too. It found all five and kept only the tubes it needed. I have postdocs who could learn from this.

### [L1-MISSED] Results: missed it
Not quite. Something is still off the network. It is not sulking, it just has not found the way yet. More water, more patience, and try again.

---

## Level 2: The Maze

### [L2-BRIEF] Brief (about 60 seconds)
(click) Memo. Maze night. In the year 2000, Toshiyuki Nakagaki and two colleagues cut a little maze out of plastic film and laid it on agar. They put small pieces of this organism inside, and the pieces spread down every corridor and fused into one.

Then they put two blocks of oat food at the two exits. And they waited.

About four hours in, the branches in the dead ends had shrunk away. About four hours after that, a single thick tube ran between the two foods, along the shortest route. There were four possible routes, and whenever a tube connected the foods, it used the shorter of the first two corridors.

No brain. No map. Just a simple rule: tubes carrying a lot of flow get thicker, tubes carrying little fade away.

So. Your maze is filling now. When it is full, place the two food blocks at the exits, and watch it solve it. Try not to cheer too loudly. The neighbors already think I talk to the mold. (click)

### [L2-MATCHED] Results: matched
One tube, the short way round, and the dead ends emptied out. That is the result from the paper. You just replicated a Nature paper on a Tuesday.

### [L2-BEAT] Results: beat it
Cleaner than the photograph. A single tube, dead ends gone, and right on the paper's eight-hour schedule. Show-off. I mean that warmly.

### [L2-MISSED] Results: missed it
It took the long way, or it could not let go of a dead end. Real molds have off nights too: in the original work, two runs in nineteen never joined the foods at all. Give it another go.

---

## Level 3: Tokyo

### [L3-BRIEF] Brief (about 70 seconds)
(click) Memo. This is the famous one. In 2010, Atsushi Tero, Toshiyuki Nakagaki and their colleagues laid out thirty-six oat flakes in the shape of the towns around Tokyo, on a plate about seventeen centimeters across. They started the mold on Tokyo.

The mold hates light, so they lit up the sea and the lakes to keep it on land. It spread over everything first, then over about a day it pruned itself back into a network of thick tubes. And that network looked remarkably like the region's rail system.

They measured it three ways. Cost: how much tube, compared with the shortest possible network joining every town. Efficiency: how short the trips are. And fault tolerance: how often the network stays connected when a single link breaks.

The rail network came out at about one point eight on cost, zero point eight five on trip length, and it stayed connected after ninety-six percent of single breaks. The molds came close on all three, for a fraction of the planning budget.

Your turn. Run it, and see whether your mold can match the engineers. Or beat them. (click)

### [L3-MATCHED] Results: matched
Cost, trip length, fault tolerance: all in the range the paper's molds hit. You built a commuter rail network out of breakfast cereal. I am genuinely moved.

### [L3-BEAT] Results: beat it
Cheaper, or faster, or tougher than the actual rail network, and it did not need a single committee meeting. Please do not tell the transit authority.

### [L3-MISSED] Results: missed it
A town got left behind, or a tube wandered into the bay. It happens. In the paper the networks varied a fair bit from plate to plate too. Reset the dish and try again.

---

## Level 4: Highways

### [L4-BRIEF] Brief (about 65 seconds)
(click) Memo. Road trip. After Tokyo, Andrew Adamatzky at the University of the West of England and a long list of collaborators did this with whole countries. Fourteen regions in all: Britain, the United States, Germany, Italy, Spain and Portugal, and more.

They cut the agar into the shape of each country, put oat flakes on the biggest cities, and always started the mold in the capital. Then they compared its tubes with the real motorways.

The answer, roughly: it matches some of the road network, never all of it. Some countries were a much closer fit than others. And the lesson is a nice one. Where people live, and the shape of the land, decide a great deal of a road network before any engineer picks up a pen.

Here the dish is cut by light. Pick a country, and the mold starts in the capital. When it is done, lay the real motorways over it, and the mathematician's networks too. You will get a similarity score, plus the same three measures from Tokyo.

Fair warning: it has never driven a car. (click)

### [L4-MATCHED] Results: matched
A good deal of your network sits right on the real motorways. Not bad for an organism that has never seen a map, let alone a traffic report.

### [L4-BEAT] Results: beat it
Cheaper and better connected than the real roads on at least two counts. Somewhere a transport ministry is quietly updating its CV.

### [L4-MISSED] Results: missed it
Either a city is cut off, or it went somewhere the light told it not to. The papers saw partial matches too, never perfect ones. Try another run, or another country.

---

## The Blob

### [BLOB-WELCOME] Welcome back
(click) You are back. It noticed. Well, it did not notice, it has no way of noticing anything, but it kept itself busy. Have a look at what it did while you were gone. (click)

### [BLOB-DORMANT] It went dormant
(click) It dried out into a sclerotium while you were away. Do not panic. It is a nap, not a funeral. A little water and it will be back. (click)

---

## Menu

### [MENU-WELCOME] Main menu, first visit
(click) Hello. It is late, the building is empty, and the most interesting thing in it is yellow and lives in a dish. Pull up a stool. (click)

### [MENU-RETURN] Main menu, returning
(click) Ah, good, you are here. The mold has been patient. It is very good at that. (click)
