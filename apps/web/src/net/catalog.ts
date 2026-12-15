import { client } from './client';
import { useStore } from './store';

/** Načíta kategórie a CD, ktoré potrebuje knižnica na zobrazenie. */
export async function refreshCatalog() {
  try {
    const [c, d] = await Promise.all([client.cmd('category.list'), client.cmd('cd.list')]);
    useStore.setState({ categories: c.categories, cds: d.cds });
  } catch { /* nepodstatné, zoznam sa načíta pri ďalšej zmene */ }
}
