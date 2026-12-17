// Copy the road line from the backend so web and Lambdas share one source of truth.
import { copyFileSync } from 'node:fs'
copyFileSync(new URL('../../backend/data/yamuna_expressway.geojson', import.meta.url), new URL('../public/road.geojson', import.meta.url))
