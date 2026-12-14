// Publica o dist/ no Cloudflare Pages do biodiverbrasil. Roda no fim de `npm run deploy`.
// Entrada: CLOUDFLARE_API_TOKEN e CLOUDFLARE_ACCOUNT_ID, do ambiente ou do .env da raiz (fora do git; valores no
// KeePass, token "biodiverbrasil-pages-deploy"). Sem os dois, para: o wrangler usaria a conta logada na máquina,
// que pode ser outra. O projeto `bichodex` precisa já existir na conta (docs/manutencao.md, "Publicar").
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ENV = join(ROOT, '.env');
if (existsSync(ENV)) process.loadEnvFile(ENV);
const faltam = ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'].filter((name) => !process.env[name]);
if (faltam.length) {
  console.error(`✖ Falta ${faltam.join(' e ')} no .env da raiz. Nada foi publicado.`);
  process.exit(1);
}
// `pages deploy`, e nunca `deploy`: este publicaria como Worker, em outro endereço. No Windows o npx só roda pelo shell.
const r = spawnSync('npx --yes wrangler@4.173.1 pages deploy dist --project-name=bichodex --branch=main', { cwd: ROOT, stdio: 'inherit', shell: true });
process.exit(r.status ?? 1);
