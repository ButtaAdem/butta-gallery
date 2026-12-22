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
 *    live      name of an animated painting from js/liveart.js to hang instead of the cover ('alpine', 'dove')
 *    plate     small second line on the brass nameplate
 */
window.GALLERY_PROJECTS = [
  {
    id: 'planu',
    live: 'alpine',            // the frame shows the living painting "Alpine Year" (js/liveart.js)
    title: 'PlanU',
    plate: 'Hung with "Alpine Year", living pixels',
    year: '2026',
    role: 'Founder',
    tagline: 'Drop in your syllabi, get your whole semester back as a plan.',
    cover: 'art/planu.jpg',
    description: [
      'PlanU is an AI-powered academic planner. You give it your course syllabi, and in about a minute it hands back one clean timeline of the semester: every deadline, every exam, and what each one is worth.',
      'I founded it and lead the small engineering team building it. We are part of the IPON incubator. The app is in private development.'
    ],
    tags: ['AI product', 'GPT-4o', 'PDF.js'],
    media: [
      { src: 'art/planu-heatmap.jpg', caption: 'Workload heatmap: see the crunch weeks before they arrive' },
      { src: 'art/planu-coach.jpg', caption: 'Hey PlanU, the coach: ask about your semester in plain English' },
      { src: 'art/planu-build.jpg', caption: 'How I built it: wireframe, weighted grade logic, finished dashboard' }
    ],
    links: [{ label: 'Landing page code', url: 'https://github.com/ButtaAdem/planu-site' }]
    // when planu.ca is back online, add: { label: 'Visit planu.ca', url: 'https://planu.ca' }
  },
  {
    id: 'smart-container',
    title: 'Smart Container',
    tagline: 'A container that weighs what is inside it.',
    cover: 'art/container.jpg',
    description: [
      'A storage container with a scale built into its base. A load cell under the platform measures the weight of its contents.'
    ],
    tags: ['Hardware', 'Load cell'],
    media: [
      { src: 'art/container-parts.jpg', caption: 'Exploded view: lid, bin, weight platform, load cell, controller board, base' }
    ],
    links: []
  },
  {
    id: 'dove',
    live: 'dove',              // plays the 24 frames packed in art/dove-frames.webp
    title: 'The Matrix Dove',
    plate: 'Twenty-four frames of type and light',
    year: '2026',
    tagline: 'A white dove, made of nothing but falling letters.',
    cover: 'art/dove.jpg',
    description: [
      'Every mark in this picture is a character. A small Python program models a dove in 3D, measures how dense each letter looks, and picks one for every cell so that heavy glyphs become the breast and thin ones become wingtips.',
      'It runs as a seamless loop of 24 frames. The original is a single SVG animated only with CSS, light enough to fly at the top of my GitHub profile.'
    ],
    tags: ['Python', 'SVG', 'CSS animation', 'Generative art'],
    links: [{ label: 'See the code', url: 'https://github.com/ButtaAdem/ButtaAdem' }]
  },
  {
    id: 'melodymood',
    title: 'MelodyMood',
    plate: 'WinHacks 2024',
    year: '2024',
    role: 'Hackathon, team of three',
    tagline: 'Tell it how you feel, get the playlist.',
    cover: 'art/melodymood.jpg',
    description: [
      'A hackathon prototype built with two teammates at WinHacks 2024. You answer a short quiz, it works out your taste, asks GPT-4 for songs to match, and builds the playlist in Spotify.'
    ],
    tags: ['Python', 'Flask', 'OpenAI API', 'Spotify API'],
    links: []
  },
  {
    id: 'this-gallery',
    title: 'This Gallery',
    plate: 'You are standing in it',
    year: '2026',
    tagline: 'The building is a piece too.',
    cover: 'art/gallery-night.jpg',
    description: [
      'The marble, the light and the reflections around you are drawn live by your browser. There is no video and no game engine to install.',
      'The skylights follow the real sun where you are, so the hall is golden at your sunset and lit by lamps at your midnight. The mountain painting is a landscape with simulated erosion, relit by its own sun and moon through four seasons. The statues are public domain museum scans.'
    ],
    tags: ['three.js', 'WebGL', 'GLSL', 'Blender'],
    media: [
      { src: 'art/gallery.jpg', caption: 'The hall at midday' },
      { src: 'art/gallery-seasons.jpg', caption: 'Alpine Year: spring, summer, autumn and winter' }
    ],
    links: [{ label: 'See the code', url: 'https://github.com/ButtaAdem/butta-gallery' }]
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
 * YOU. Used by the final painting's panel and by the catalogue page (work.html).
 * Fill in email, linkedin or resume and a button for each appears in both places;
 * leave them empty and nothing shows. For a resume, put the PDF next to index.html
 * and write its name here, e.g. 'resume.pdf'.
 */
window.GALLERY_PROFILE = {
  name: 'Butta Adem',
  role: 'Software Engineering student, founder of PlanU',
  place: 'Windsor, Ontario, Canada',
  open: 'Open to internships and co-op opportunities',
  email: '',
  linkedin: '',
  resume: '',
  github: 'https://github.com/ButtaAdem'
};

/* The buttons for reaching you, built from the profile above. */
window.GALLERY_CONTACT = (p => [
  p.email && { label: 'Email me', url: 'mailto:' + p.email },
  p.resume && { label: 'Résumé', url: p.resume },
  p.linkedin && { label: 'LinkedIn', url: p.linkedin },
  p.github && { label: 'GitHub', url: p.github }
].filter(Boolean))(window.GALLERY_PROFILE);

/*
 * THE FINAL PIECE — the large painting at the end of the gallery, above the
 * bench. Clicking it opens this panel; it's about you.
 * Swap `cover` for your own artwork whenever you like.
 */
window.GALLERY_FINALE = {
  id: 'about',
  title: 'The Artist',
  tagline: 'Butta Adem, Windsor, Ontario',
  cover: 'tex/finale.jpg',
  description: [
    "I'm a Software Engineering student at the University of Windsor and the founder of PlanU. I like building tools that make student life a little less chaotic.",
    'Everything on these walls is something I designed or built. If you liked one of them, say hello. I am open to internships and co-op opportunities.'
  ],
  tags: ['TypeScript', 'JavaScript', 'Next.js', 'Tailwind CSS', 'HTML', 'CSS'],
  links: window.GALLERY_CONTACT
};
