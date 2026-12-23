import {
  atera_kidney_demo,
  atera_kidney_landscape,
} from './atera_kidney_landscape.js';
import celldega from './celldega.js';
import { DEMO_PACE } from './demo_helpers.js';

// The guided demo's engine is Celldega's own (js/ui/viz_demo.js).
const { add_demo } = celldega;

// The landing page's Landscape: the Atera kidney section, with the guided demo
// the Landscape guide's preview plays (both from atera_kidney_landscape.js).
document.addEventListener('DOMContentLoaded', async () => {
  // A homepage-specific id, so that a heading such as `## Landscape` on
  // another page is not taken for the container.
  const el = document.getElementById('home-landscape');
  if (!el) return;
  const status = el.parentElement.querySelector('.viz-preview-status');
  try {
    const viz = await atera_kidney_landscape(el, { height: 450 });
    if (status) status.hidden = true;
    // For the browser console, and for checks of the page.
    el.viz = viz;
    el.demo = add_demo(el, viz, atera_kidney_demo(el, viz), {
      pace: DEMO_PACE,
    });
  } catch (error) {
    if (status) {
      status.hidden = false;
      status.textContent =
        'The Landscape could not load. Please reload to try again.';
    }
    console.error('Unable to load the landing page Landscape', error);
  }
});
