"""Publica as skills próprias da Ambiente na Skills API da Anthropic (P34).

Estas skills não são do Hermes: sobem para a conta da API e entram no contêiner de execução de código que a
ferramenta prisma_trabalhar_arquivo usa (ao lado das skills docx, xlsx, pptx e pdf da Anthropic).

Cada subpasta com SKILL.md vira uma skill. Se já existir uma skill própria com o mesmo nome (display_name), sobe
uma versão nova; senão, cria. No fim imprime a linha para o .env do Hermes:

    PRISMA_OFFICE_SKILLS=skill_...,skill_...

Rodar dentro do contêiner do Hermes (tem o SDK e a ANTHROPIC_API_KEY), veja hermes/README.md:
    python publicar.py /opt/data/office-skills [--dry-run]
"""
from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

MAX_BYTES = 30 * 1024 * 1024  # limite de upload por skill
NAME_RE = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")


def skill_dirs(root: Path) -> list[Path]:
    return sorted(d for d in root.iterdir() if d.is_dir() and (d / "SKILL.md").is_file())


def frontmatter_name(skill_md: Path) -> str:
    text = skill_md.read_text(encoding="utf-8")
    m = re.match(r"^---\n(.*?)\n---\n", text, re.S)
    if not m:
        raise SystemExit(f"{skill_md}: sem frontmatter YAML")
    for line in m.group(1).splitlines():
        if line.startswith("name:"):
            return line.split(":", 1)[1].strip()
    raise SystemExit(f"{skill_md}: frontmatter sem name")


def check(d: Path) -> str:
    name = frontmatter_name(d / "SKILL.md")
    if name != d.name or len(name) > 64 or not NAME_RE.match(name):
        raise SystemExit(f"{d}: name '{name}' deve ser igual à pasta, minúsculas e hífens, até 64 caracteres")
    size = sum(f.stat().st_size for f in d.rglob("*") if f.is_file())
    if size > MAX_BYTES:
        raise SystemExit(f"{d}: {size} bytes passa do limite de 30 MB")
    return name


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("root", nargs="?", default=str(Path(__file__).parent))
    ap.add_argument("--dry-run", action="store_true", help="só confere as pastas, sem chamar a API")
    args = ap.parse_args()

    dirs = skill_dirs(Path(args.root))
    if not dirs:
        print("Nenhuma pasta com SKILL.md.", file=sys.stderr)
        return 1
    names = {d: check(d) for d in dirs}
    if args.dry_run:
        for d, n in names.items():
            print(f"ok  {n}  ({sum(1 for f in d.rglob('*') if f.is_file())} arquivos)")
        return 0

    import anthropic
    from anthropic.lib import files_from_dir

    client = anthropic.Anthropic()
    existing = {s.display_name: s.id for s in client.skills.list(source="custom", limit=100)}
    ids: list[str] = []
    for d, name in names.items():
        files = files_from_dir(d)
        if name in existing:
            sid = existing[name]
            ver = client.skills.versions.create(sid, files=files)
            print(f"versão nova  {name}  {sid}  {getattr(ver, 'version', '')}")
        else:
            sid = client.skills.create(display_name=name, files=files).id
            print(f"criada       {name}  {sid}")
        ids.append(sid)
    print()
    print("PRISMA_OFFICE_SKILLS=" + ",".join(ids))
    return 0


if __name__ == "__main__":
    sys.exit(main())
