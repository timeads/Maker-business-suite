/* Works out how loud a new clip is, beside the page instead of in it, so nothing playing ever waits for it (clips.js). */
importScripts('signals.js', 'club.js', 'recipe.js');
onmessage = async e => { let r = null; try { r = await Recipe.even(e.data.recipe, 11025, 0); } catch (x) {} postMessage({ n: e.data.n, recipe: r && Recipe.text(r) }); };
