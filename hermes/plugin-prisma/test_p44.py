"""Testes offline da conversa nova depois de 1 hora parada e da busca nas conversas anteriores (P44, plugin 0.25.0).

Sem rede: o gateway, o session store, o adaptador do Discord e o contexto de sessão do Hermes são simulados; o
state.db é um SQLite temporário com as colunas que a busca usa.
Rodar a partir da raiz do repositório:
    python -m unittest discover -s hermes/plugin-prisma -p "test_*.py" -v
"""
from __future__ import annotations

import asyncio
import importlib.util
import json
import os
import sqlite3
import sys
import tempfile
import time
import unittest
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

_spec = importlib.util.spec_from_file_location("prisma_plugin_p44", Path(__file__).with_name("__init__.py"))
p = importlib.util.module_from_spec(_spec)
sys.modules["prisma_plugin_p44"] = p
_spec.loader.exec_module(p)

KNOWN_SKILLS = {"ata-de-reuniao"}
IAGO = "1570233296648937472"
LUCAS = "1575912475251970221"
DM_IAGO = "1570258790455054478"
DM_LUCAS = "1570258790455054999"
THREAD = "1579498246315843664"


@dataclass
class FakeEvent:
    text: str = "oi"
    source: object = field(default_factory=lambda: SimpleNamespace(
        platform=SimpleNamespace(value="discord"), chat_id=DM_IAGO, thread_id=None))
    internal: bool = False
    allow_gateway_control: bool = True

    def get_command(self):
        t = self.text.lstrip()
        return t.split(maxsplit=1)[0][1:].lower() if t.startswith("/") else None


class FakeStore:
    def __init__(self, idle_min: float, active: bool = False):
        self.entry = SimpleNamespace(session_id="old", updated_at=datetime.now() - timedelta(minutes=idle_min),
                                     active_turn_token="t" if active else None)

    def lookup_by_session_key(self, key):
        return self.entry if key == "k" else None


class FakeAdapter:
    def __init__(self, fail=False):
        self.sent, self.fail = [], fail

    async def send(self, chat_id, content, reply_to=None, metadata=None):
        if self.fail:
            raise RuntimeError("discord fora")
        self.sent.append((chat_id, content, metadata))


class FakeGateway:
    def __init__(self, store, authorized=True, rotate=True, fail=None, adapter=None):
        self.store, self.authorized, self.rotate, self.fail = store, authorized, rotate, fail
        self.adapter = adapter or FakeAdapter()
        self.resets = []

    def _is_user_authorized_for_source(self, source):
        return self.authorized

    def _session_key_for_source(self, source):
        return "k"

    async def _handle_reset_command(self, event):
        self.resets.append(event.text)
        if self.rotate:
            self.store.entry = SimpleNamespace(session_id="new", updated_at=datetime.now(), active_turn_token=None)
        if self.fail:
            raise self.fail
        return "banner"

    def _adapter_for_source(self, source):
        return self.adapter

    def _thread_metadata_for_source(self, source):
        return {"thread_id": source.thread_id} if source.thread_id else None


def run(event, gateway, store):
    return asyncio.run(p._idle_reset(event, gateway, store, known_fn=lambda: KNOWN_SKILLS))


class IdleResetTests(unittest.TestCase):
    def setUp(self):
        mock.patch.object(p, "_env", return_value="").start()
        self.addCleanup(mock.patch.stopall)

    def test_parada_ha_mais_de_1_hora_abre_conversa_nova_e_avisa(self):
        store = FakeStore(61)
        gw = FakeGateway(store)
        self.assertTrue(run(FakeEvent("tá aí?"), gw, store))
        self.assertEqual(gw.resets, [""])  # o /new recebe a mensagem sem texto: nada de título
        [(chat, text, meta)] = gw.adapter.sent
        self.assertEqual(chat, DM_IAGO)
        self.assertIn("Começando uma conversa nova", text)
        self.assertIn("mais de 1 hora", text)
        self.assertIsNone(meta)
        self.assertEqual(store.entry.session_id, "new")

    def test_menos_de_1_hora_continua_na_mesma_conversa(self):
        store = FakeStore(59)
        gw = FakeGateway(store)
        self.assertFalse(run(FakeEvent(), gw, store))
        self.assertEqual((gw.resets, gw.adapter.sent), ([], []))

    def test_no_topico_o_aviso_vai_no_topico(self):
        store = FakeStore(120)
        gw = FakeGateway(store)
        event = FakeEvent(source=SimpleNamespace(platform=SimpleNamespace(value="discord"), chat_id=THREAD,
                                                 thread_id=THREAD))
        self.assertTrue(run(event, gw, store))
        self.assertEqual(gw.adapter.sent[0][2], {"thread_id": THREAD})

    def test_turno_em_andamento_nunca_e_cortado(self):
        store = FakeStore(300, active=True)
        gw = FakeGateway(store)
        self.assertFalse(run(FakeEvent(), gw, store))
        self.assertEqual(gw.resets, [])

    def test_quem_nao_pode_falar_com_o_bot_nao_mexe_na_conversa(self):
        store = FakeStore(300)
        gw = FakeGateway(store, authorized=False)
        self.assertFalse(run(FakeEvent(), gw, store))
        self.assertEqual(gw.resets, [])

    def test_comando_do_hermes_nao_reinicia_mas_skill_sim(self):
        store = FakeStore(300)
        gw = FakeGateway(store)
        self.assertFalse(run(FakeEvent("/model"), gw, store))
        self.assertFalse(run(FakeEvent("/new"), gw, store))
        self.assertEqual(gw.resets, [])
        self.assertTrue(run(FakeEvent("/ata-de-reuniao transcrição em anexo"), gw, store))

    def test_fora_do_discord_ou_mensagem_interna_nao_reinicia(self):
        store = FakeStore(300)
        gw = FakeGateway(store)
        api = FakeEvent(source=SimpleNamespace(platform=SimpleNamespace(value="api_server"), chat_id="x",
                                               thread_id=None))
        self.assertFalse(run(api, gw, store))
        self.assertFalse(run(FakeEvent(internal=True), gw, store))
        self.assertFalse(run(FakeEvent(allow_gateway_control=False), gw, store))
        self.assertEqual(gw.resets, [])

    def test_primeira_conversa_do_chat_nao_tem_o_que_reiniciar(self):
        store = FakeStore(300)
        gw = FakeGateway(store)
        gw._session_key_for_source = lambda source: "outra"
        self.assertFalse(run(FakeEvent(), gw, store))

    def test_limite_configuravel_e_zero_desliga(self):
        store = FakeStore(45)
        gw = FakeGateway(store)
        with mock.patch.object(p, "_env", return_value="30"):
            self.assertTrue(run(FakeEvent(), gw, store))
            self.assertIn("mais de 30 minutos", gw.adapter.sent[0][1])
        store = FakeStore(10_000)
        gw = FakeGateway(store)
        with mock.patch.object(p, "_env", return_value="0"):
            self.assertFalse(run(FakeEvent(), gw, store))
        self.assertEqual(p._idle_label(120), "2 horas")

    def test_falha_depois_da_troca_ainda_avisa_e_sem_troca_nao_avisa(self):
        store = FakeStore(300)
        gw = FakeGateway(store, fail=RuntimeError("hook"))
        self.assertTrue(run(FakeEvent(), gw, store))
        self.assertEqual(len(gw.adapter.sent), 1)
        store = FakeStore(300)
        gw = FakeGateway(store, rotate=False, fail=RuntimeError("antes"))
        self.assertFalse(run(FakeEvent(), gw, store))
        self.assertEqual(gw.adapter.sent, [])

    def test_aviso_que_falha_nao_segura_a_mensagem(self):
        store = FakeStore(300)
        gw = FakeGateway(store, adapter=FakeAdapter(fail=True))
        self.assertTrue(run(FakeEvent(), gw, store))

    def test_hermes_sem_o_caminho_do_new_mantem_a_conversa(self):
        store = FakeStore(300)
        gw = FakeGateway(store)
        gw._handle_reset_command = None
        self.assertFalse(run(FakeEvent(), gw, store))
        self.assertEqual(store.entry.session_id, "old")

    def test_hook_registrado_reinicia_e_mantem_a_skill_citada(self):
        store = FakeStore(300)
        gw = FakeGateway(store)
        with mock.patch.object(p, "_known_skill_commands", return_value=KNOWN_SKILLS), \
                mock.patch.object(p, "_skill_rewrite", return_value=(["ata-de-reuniao"], "/ata-de-reuniao x")):
            out = asyncio.run(p._on_gateway_dispatch(event=FakeEvent("faça a /ata-de-reuniao"), gateway=gw,
                                                     session_store=store))
        self.assertEqual(out, {"action": "rewrite", "text": "/ata-de-reuniao x"})
        self.assertEqual(gw.resets, [""])

    def test_hook_nunca_quebra_a_mensagem(self):
        out = asyncio.run(p._on_gateway_dispatch(event=FakeEvent(), gateway=object(), session_store=object()))
        self.assertIsNone(out)


SCHEMA = """
create table sessions (id text primary key, source text, user_id text, chat_id text, chat_type text,
                       display_name text, started_at real);
create table messages (id integer primary key, session_id text, role text, content text, timestamp real);
"""


class HistoryTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        mock.patch.dict(os.environ, {"HERMES_HOME": self.tmp.name}).start()
        self.scope = {"platform": "discord", "user_id": IAGO, "chat_id": DM_IAGO, "session_id": "s_atual"}
        mock.patch.object(p, "_history_scope", side_effect=lambda: dict(self.scope)).start()
        self.addCleanup(mock.patch.stopall)
        now = time.time()
        con = sqlite3.connect(Path(self.tmp.name) / "state.db")
        con.executescript(SCHEMA)
        sessions = [
            ("s_dm_velha", IAGO, DM_IAGO, "dm", "iago_ambt", now - 3 * 3600),
            ("s_topico", LUCAS, THREAD, "thread", "Ambiente Consultoria / #sallo / POP de recrutamento", now - 5 * 3600),
            ("s_topico_iago", IAGO, "1579491950841827521", "thread", "Ambiente Consultoria / #zuppani / OPR", now - 7200),
            ("s_dm_lucas", LUCAS, DM_LUCAS, "dm", "lucas", now - 600),
            ("s_vazia", IAGO, DM_IAGO, "dm", "iago_ambt", now - 120),  # /new sem mensagens
            ("s_atual", IAGO, DM_IAGO, "dm", "iago_ambt", now - 60),
            ("s_antiga", IAGO, DM_IAGO, "dm", "iago_ambt", now - 40 * 86400),
        ]
        con.executemany("insert into sessions values (?,?,?,?,?,?,?)",
                        [(i, "discord", u, c, t, d, s) for i, u, c, t, d, s in sessions])
        msgs = [
            ("s_dm_velha", "user", "Combinamos o orçamento da Geolab em R$ 12 mil", now - 3 * 3600 + 10),
            ("s_dm_velha", "assistant", "Anotado: orçamento Geolab R$ 12 mil, entrega em março.", now - 3 * 3600 + 20),
            ("s_dm_velha", "tool", "orcamento geolab segredo de ferramenta", now - 3 * 3600 + 30),
            ("s_topico", "user", "segue a figura do orçamento do RH", now - 5 * 3600 + 10),
            ("s_topico_iago", "user", json.dumps([{"type": "text", "text": "atualize a OPR da Zuppani"}]), now - 7000),
            ("s_dm_lucas", "user", "orçamento pessoal do Lucas, não mostrar", now - 500),
            ("s_atual", "user", "orçamento de hoje", now - 50),
            ("s_antiga", "user", "orçamento antigo de outubro", now - 40 * 86400 + 5),
        ]
        con.executemany("insert into messages (session_id, role, content, timestamp) values (?,?,?,?)", msgs)
        con.commit()
        con.close()

    def call(self, **args):
        return json.loads(p.buscar_conversas(args))

    def test_busca_so_nas_conversas_da_pessoa_e_sem_acento(self):
        out = self.call(consulta="orcamento geolab")
        self.assertTrue(out["ok"])
        texts = [r["texto"] for r in out["resultados"]]
        self.assertTrue(any("Geolab" in t for t in texts))
        joined = " ".join(texts)
        self.assertNotIn("Lucas", joined)        # DM de outra pessoa
        self.assertNotIn("RH", joined)           # tópico de outra pessoa, em outro chat
        self.assertNotIn("de hoje", joined)      # a conversa atual já está no contexto
        self.assertNotIn("outubro", joined)      # fora do período
        self.assertNotIn("ferramenta", joined)   # resultado de ferramenta não entra
        self.assertEqual(out["resultados"][0]["onde"], "DM")
        self.assertIn(out["resultados"][0]["quem"], {"pessoa", "bot"})

    def test_mesmo_topico_entra_mesmo_aberto_por_outra_pessoa(self):
        self.scope["chat_id"] = THREAD
        out = self.call(consulta="figura")
        [r] = out["resultados"]
        self.assertEqual(r["onde"], "#sallo / POP de recrutamento")

    def test_sem_consulta_devolve_o_fim_da_conversa_anterior_deste_chat(self):
        out = self.call()
        prev = out["conversa_anterior"]
        self.assertEqual(prev["onde"], "DM")
        self.assertEqual([m["quem"] for m in prev["mensagens"]], ["pessoa", "bot"])
        self.assertIn("R$ 12 mil", prev["mensagens"][0]["texto"])

    def test_texto_em_blocos_e_periodo(self):
        out = self.call(consulta="zuppani")
        self.assertEqual(out["resultados"][0]["texto"], "atualize a OPR da Zuppani")
        out = self.call(consulta="outubro", dias=60)
        self.assertEqual(len(out["resultados"]), 1)

    def test_nada_encontrado_e_consulta_curta(self):
        out = self.call(consulta="inexistente")
        self.assertEqual(out["resultados"], [])
        self.assertIn("Nada encontrado", out["observacao"])
        self.assertEqual(self.call(consulta="a b")["code"], "invalid_args")

    def test_limite_de_tamanho(self):
        con = sqlite3.connect(Path(self.tmp.name) / "state.db")
        now = time.time()
        con.executemany("insert into messages (session_id, role, content, timestamp) values (?,?,?,?)",
                        [("s_dm_velha", "user", "relatorio " + "x" * 3000, now - 3000 + i) for i in range(20)])
        con.commit()
        con.close()
        out = self.call(consulta="relatorio")
        self.assertLessEqual(sum(len(r["texto"]) for r in out["resultados"]), p.HISTORY_MAX_CHARS)
        self.assertLessEqual(len(out["resultados"]), p.HISTORY_MAX_HITS)

    def test_fora_do_discord_e_sem_historico(self):
        self.scope["platform"] = "api_server"
        self.assertEqual(self.call(consulta="orcamento")["code"], "only_discord")
        self.scope["platform"] = "discord"
        os.remove(Path(self.tmp.name) / "state.db")
        self.assertEqual(self.call(consulta="orcamento")["code"], "no_history")

    def test_ferramenta_registrada(self):
        names = [t[0] for t in p.TOOLS]
        self.assertIn("prisma_buscar_conversas", names)
        yaml_tools = (Path(__file__).with_name("plugin.yaml")).read_text(encoding="utf-8")
        self.assertIn("prisma_buscar_conversas", yaml_tools)


class SoulTests(unittest.TestCase):
    def test_soul_explica_conversa_nova_e_busca_sob_pedido(self):
        soul = (Path(__file__).parent.parent / "SOUL.md").read_text(encoding="utf-8")
        self.assertIn("depois de 1 hora parada, a conversa recomeça do zero", soul)
        self.assertIn("prisma_buscar_conversas", soul)


if __name__ == "__main__":
    unittest.main()
