/*
 * ─────────────────────────────────────────────────────────────
 *  THE COLLECTION — this is the only file you edit to add work.
 * ─────────────────────────────────────────────────────────────
 *
 *  Each entry becomes one painting on the wall, in this order,
 *  alternating left / right down the hall. The hall grows to fit.
 *
 *  Required:
 *    id        short, unique, url-safe. Used for links: index.html#planu
 *    title     shown on the wall plaque and in the info panel
 *
 *  Optional:
 *    cover     the "painting" on the wall. Leave it out and a placeholder
 *              painting is generated from the title.
 *    tagline   one line under the title
 *    year      any text: '2025', 'Fall 2024', ...
 *    description  a string, or an array of paragraphs
 *    tags      ['React', 'Hardware', ...]
 *    media     extra images shown when the visitor steps up to the piece:
 *              [{ src: 'art/x.jpg', caption: 'What this shows' }]
 *    links     [{ label: 'Visit site', url: 'https://...' }]
 *    side      'left' or 'right' to force a wall (otherwise alternates)
 *    live      name of an animated painting from js/liveart.js to hang instead of the cover
 */
window.GALLERY_PROJECTS = [
  {
    id: 'planu',
    live: 'alpine',            // the frame shows the living painting "Alpine Year" (js/liveart.js)
    title: 'PlanU',
    tagline: 'A student planner for courses, grades and upcoming work.',
    cover: 'art/planu.jpg',
    description: [
      'A student planner for tracking courses, grades and upcoming work.'
    ],
    media: [
      { src: 'art/planu-build.jpg', caption: 'How I built it: wireframe, weighted grade logic, finished dashboard' }
    ],
    links: []
  },
  {
    id: 'smart-container',
    title: 'Smart Container',
    tagline: 'A container that weighs what is inside it.',
    cover: 'art/container.jpg',
    description: [
      'A container that uses a load cell to measure the weight of its contents.'
    ],
    media: [
      { src: 'art/container-parts.jpg', caption: 'Exploded view: lid, bin, weight platform, load cell, controller board, base' }
    ],
    links: []
  }

  // Add the next project here (the hall grows to fit), e.g.
  // ,{
  //   id: 'my-next-thing',
  //   title: 'My Next Thing',
  //   tagline: 'What it is in one line.',
  //   cover: 'art/my-next-thing.jpg',
  //   description: 'What it does, why I built it, what I learned.',
  //   links: [{ label: 'Visit site', url: 'https://example.com' }]
  // }
];

/*
 * THE FINAL PIECE — the large painting at the end of the gallery, above the
 * bench. Clicking it opens this panel; it's meant to be about you.
 * Swap `cover` for your own artwork and fill in the text when you're ready.
 */
window.GALLERY_FINALE = {
  id: 'about',
  title: 'The Artist',
  tagline: 'Placeholder: the story behind the work.',
  cover: 'tex/finale.jpg',
  description: [
    'Placeholder. This panel is for you: who you are, what you make, and what you want to build next.'
  ],
  links: []
};
