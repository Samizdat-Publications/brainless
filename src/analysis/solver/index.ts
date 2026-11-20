// Tero current-reinforcement Physarum solver: public surface for the analysis worker.
export { TeroSolver, solveTero, type TeroMode, type TeroOptions, type TeroStats } from './tero';
export { meshLattice, randomFood, insideRegion, type Region, type MeshOptions } from './mesh';
export { extractNetwork, type NetworkOptions } from './network';
export { rasterizeConductivity, type RasterOptions } from './feedback';
export { mulberry32, type Rng } from './rng';
