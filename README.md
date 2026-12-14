# Spray Rush: Neon Ward

An original 3D skate-and-graffiti game that runs in the browser. Skate through the Kasa Heights district as Kiko, grind rails and roof-to-roof wires, ride walls, collect spray cans and paint every marked wall before the timer runs out, while Clamper drones try to shut you down.

**Play:** https://laloinchina.github.io/jsrf/

## Controls

| Action | Keyboard | Gamepad | Touch |
| --- | --- | --- | --- |
| Move | WASD / Arrows | Left stick | Left-side joystick |
| Jump (also leaves rails and walls) | Space | A | JUMP |
| Tag a marked wall | E | X | TAG |
| Trick (in the air or on a rail) | F | B / Y | TRICK |
| Boost | Shift | RB / RT | BOOST |
| Big-tag arrows | Arrows / WASD | D-pad or stick flicks | Joystick flicks |
| Reset camera / music / pause | C / M / P or Esc | Start = pause | ❚❚ button |

## How it plays

- Small tags cost 1 can and spray while you roll past. Big tags cost 3 cans and ask for a short arrow sequence.
- Chain grinds, wall rides, tricks, stomps and tags without stopping to build the combo multiplier. Banked combos refill the boost meter.
- Landing in the middle of a trick is a bail and drops the combo.
- Clamper drones show up after your first tag. Jump on one to knock it out; touching one costs health.

## Tweaking

All the tuning numbers (speeds, gravity, timer, drone count, camera, volume) sit in the `CONFIG` block at the very top of `game.js`.

## Tech

Plain static files: `index.html`, `style.css`, `game.js`, plus Three.js r170 (MIT, bundled in `lib/`). Art, character, level, tag designs and music are all generated in code. No build step, so GitHub Pages serves it as is.
