// Teste do modo "pastas simples" (lista com status "root"), sem acessar o ClickUp.
// Uso: OUT_DIR=... npm run test:flat
import * as fs from "node:fs";
import * as path from "node:path";
import type { Changes, NewTask, SpaceData, Task } from "../src/clickup";
import { buildPlan, parseFm, syncCycle, type Api, type Index, type VaultPort } from "../src/core";

const out = process.env.OUT_DIR!;
if (!out) throw new Error("defina OUT_DIR");
fs.rmSync(out, { recursive: true, force: true });
const abs = (p: string) => path.join(out, p);
const put = (p: string, c: string) => { fs.mkdirSync(path.dirname(abs(p)), { recursive: true }); fs.writeFileSync(abs(p), c); };
const walk = (dir: string): string[] =>
  fs.readdirSync(abs(dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.posix.join(dir, e.name)) : [path.posix.join(dir, e.name)]);
const port: VaultPort = {
  exists: async (p) => fs.existsSync(abs(p)),
  read: async (p) => fs.readFileSync(abs(p), "utf8"),
  write: async (p, c) => fs.writeFileSync(abs(p), c),
  mkdir: async (p) => void fs.mkdirSync(abs(p), { recursive: true }),
  rename: async (a, b) => fs.renameSync(abs(a), abs(b)),
  trash: async (p) => fs.rmSync(abs(p)),
  isEmptyDir: async (p) => fs.readdirSync(abs(p)).length === 0,
  rmdir: async (p) => fs.rmdirSync(abs(p)),
  mtime: async (p) => fs.statSync(abs(p)).mtimeMs,
  list: async (d) => walk(d).filter((f) => f.endsWith(".md")),
  findById: async (id) => walk("").find((f) => f.endsWith(".md") && parseFm(fs.readFileSync(abs(f), "utf8")).clickup_id === id) ?? null,
};
let fails = 0;
const check = (label: string, ok: boolean, extra = "") => { console.log(`${ok ? "OK   " : "FALHA"} ${label} ${extra}`); if (!ok) fails++; };

const sts = (names: string[]) => names.map((status, i) => ({ status, color: ["#111111", "#222222", "#333333", "#444444"][i], orderindex: i }));
const flat: SpaceData = { id: "s1", name: "Projeto", lists: [{ id: "l1", name: "Projeto", statuses: sts(["root", "brainstorm", "consolidado"]), tasks: [] }] };
const classic: SpaceData = { id: "s2", name: "Clinical Frontier", lists: [{ id: "l2", name: "Desenvolvimento", statuses: sts(["backlog", "to do", "complete"]), tasks: [] }] };
const flat2: SpaceData = { id: "s3", name: "Qualidade", lists: [{ id: "l3", name: "Qualidade", statuses: sts(["root", "consolidado", "brainstorm"]), tasks: [] }] };
const spaces = [classic, flat, flat2];
const all = () => spaces.flatMap((s) => s.lists.flatMap((l) => l.tasks));
const byId = (id: string) => all().find((t) => t.id === id)!;
const created: { listId: string; t: NewTask }[] = [];
const pushes: { id: string; ch: Changes }[] = [];
let seq = 0;
const api: Api = {
  create: async (listId, t) => {
    created.push({ listId, t });
    const id = "novo" + ++seq;
    return { id, name: t.name, markdown_description: t.body ? t.body + "\n" : "", parent: t.parent ?? null, url: "", status: { status: t.status! }, date_created: String(seq), date_updated: String(Date.now()) };
  },
  archive: async () => {}, move: async () => {},
  get: async (id) => ({ ...byId(id), attachments: [] }),
  update: async (id, ch) => {
    pushes.push({ id, ch });
    const t: Task = { ...byId(id) };
    if (ch.status !== undefined) t.status = { status: ch.status };
    if (ch.body !== undefined) t.markdown_description = ch.body + "\n";
    return t;
  },
};
const index: Index = {};
const opts = { working: { name: "Working", statuses: ["to do", "complete"] } };
const cycle = async () => { created.length = 0; pushes.length = 0; return (await syncCycle(port, api, "", spaces, index, opts)).stats; };
const quiet = (s: any) => !s.created && !s.updated && !s.moved && !s.trashed && !s.conflicts && !s.pushed && !s.added && !s.archived && !s.converted && !s.errors.length;

// pasta que já existia, com estrutura própria
put("Projeto/PROJETO-V43.md", "# índice\n");
put("Projeto/Brainstorm/Ideia.md", "texto da ideia\n");
put("Projeto/Consolidado/Fechado.md", "---\ntipo: doc\n---\ntexto fechado\n");
put("Projeto/Outros/Solto.md", "fora das colunas\n");
put("Solta na raiz do cofre.md", "não é do espelho\n");

const plan = buildPlan("", spaces, opts);
check("pastas simples: status viram pastas com o próprio nome e root é a pasta da lista",
  JSON.stringify(Object.keys(plan.statusDirs).filter((d) => d.startsWith("Projeto"))) === JSON.stringify(["Projeto", "Projeto/Brainstorm", "Projeto/Consolidado"]) &&
  plan.statusDirs["Projeto"].status === "root" && plan.statusDirs["Projeto/Brainstorm"].flat === true, JSON.stringify(Object.keys(plan.statusDirs)));
check("listas clássicas não mudam", !!plan.statusDirs["Clinical Frontier/Desenvolvimento/1 - backlog"] && !!plan.statusDirs["Clinical Frontier/Working/1 - to do"] &&
  !plan.statusDirs["Clinical Frontier/Desenvolvimento/1 - backlog"].flat);
check("pastas das listas (nunca a raiz do cofre)", JSON.stringify([...plan.listDirs].sort()) === JSON.stringify(["Clinical Frontier/Desenvolvimento", "Clinical Frontier/Working", "Projeto", "Qualidade"]), JSON.stringify(plan.listDirs));
check("cores e ícones por status", plan.icons["Projeto/Brainstorm"].color === "#222222" && plan.icons["Projeto"].color === "#111111");
check("pastas de mesmo nome têm a mesma cor nos dois spaces", plan.icons["Qualidade/Brainstorm"].color === "#222222" && plan.icons["Qualidade/Consolidado"].color === "#333333");

let st = await cycle();
const cr = (n: string) => created.find((c) => c.t.name === n);
check("arquivos existentes viram cards na coluna da pasta", st.added === 3 && cr("PROJETO-V43")?.t.status === "root" && cr("Ideia")?.t.status === "brainstorm" &&
  cr("Fechado")?.t.status === "consolidado" && created.every((c) => c.listId === "l1"), JSON.stringify(created));
check("arquivos ficam no lugar, com o vínculo gravado", ["Projeto/PROJETO-V43.md", "Projeto/Brainstorm/Ideia.md", "Projeto/Consolidado/Fechado.md"].every((f) =>
  !!parseFm(fs.readFileSync(abs(f), "utf8")).clickup_id) && fs.readFileSync(abs("Projeto/Consolidado/Fechado.md"), "utf8").includes("tipo: doc") &&
  fs.readFileSync(abs("Projeto/Brainstorm/Ideia.md"), "utf8").includes("texto da ideia"));
check("pasta fora das colunas e nota solta na raiz do cofre não são tocadas", fs.readFileSync(abs("Projeto/Outros/Solto.md"), "utf8") === "fora das colunas\n" &&
  fs.readFileSync(abs("Solta na raiz do cofre.md"), "utf8") === "não é do espelho\n");
st = await cycle();
check("…e fica estável", quiet(st) && created.length === 0, JSON.stringify(st));

const ideia = all().find((t) => t.name === "Ideia")!;
fs.renameSync(abs("Projeto/Brainstorm/Ideia.md"), abs("Projeto/Consolidado/Ideia.md"));
st = await cycle();
check("mover o arquivo de pasta muda a coluna", pushes[0]?.ch.status === "consolidado" && byId(ideia.id).status.status === "consolidado", JSON.stringify(pushes));
fs.renameSync(abs("Projeto/Consolidado/Ideia.md"), abs("Projeto/Ideia.md"));
st = await cycle();
check("mover para a raiz da pasta muda para Root", pushes[0]?.ch.status === "root", JSON.stringify(pushes));
byId(ideia.id).status = { status: "brainstorm" };
st = await cycle();
check("mudança de coluna no ClickUp move o arquivo", st.moved === 1 && fs.existsSync(abs("Projeto/Brainstorm/Ideia.md")) && !fs.existsSync(abs("Projeto/Ideia.md")), JSON.stringify(st));
// outra sessão regrava o arquivo inteiro, sem o vínculo
fs.writeFileSync(abs("Projeto/Brainstorm/Ideia.md"), "texto regravado por fora\n");
fs.utimesSync(abs("Projeto/Brainstorm/Ideia.md"), new Date(Date.now() - 60000), new Date(Date.now() - 60000));
st = await cycle();
check("arquivo regravado por fora (sem o vínculo) atualiza o mesmo card, sem duplicar", created.length === 0 && pushes[0]?.id === ideia.id &&
  pushes[0].ch.body === "texto regravado por fora" && parseFm(fs.readFileSync(abs("Projeto/Brainstorm/Ideia.md"), "utf8")).clickup_id === ideia.id, JSON.stringify({ created, pushes }));
put("Projeto/Brainstorm/Nova da sessão.md", "nota criada por outra sessão\n");
st = await cycle();
check("arquivo novo criado por fora vira card", st.added === 1 && created[0].t.status === "brainstorm");
st = await cycle();
check("estado final estável", quiet(st), JSON.stringify(st));

console.log(fails ? `\n${fails} falha(s)` : "\nTudo certo");
process.exit(fails ? 1 : 0);
