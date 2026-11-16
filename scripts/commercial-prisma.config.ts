// Local offline generation only. No dotenv, credential source or migration call.
import { defineConfig } from '@prisma/config';
export default defineConfig({schema:'../prisma/schema.prisma',datasource:{url:'file:./unused-commercial-generation.db'}});
