// The suite's products (docs/plans/suite.md): their names, in one place, as the shared bar shows them.
import { SITE_NAME } from '../site/brand';

export type Product = 'viewer' | 'editor' | 'pro';
export const PRODUCTS: { id: Product; name: string; /** beside the logo; the main product takes the plain name */ tag?: string; job: string }[] = [
  { id: 'viewer', name: SITE_NAME, job: 'See the city in 2D and 3D' },
  { id: 'editor', name: `${SITE_NAME} Editor`, tag: 'Editor', job: 'Change its roads and public space' },
  { id: 'pro', name: `${SITE_NAME} Pro`, tag: 'Pro', job: 'Work out what a plot can hold' },
];
