"""Testes offline da trava "sem Opus" (plugin 0.22.0): o middleware llm_request troca o Opus pelo Sonnet 5.5.

Rodar a partir da raiz do repositório:
    python -m unittest discover -s hermes/plugin-prisma -p "test_*.py" -v
"""
from __future__ import annotations

import importlib.util
import sys
import unittest
from pathlib import Path
from unittest import mock

_spec = importlib.util.spec_from_file_location("prisma_plugin_sem_opus", Path(__file__).with_name("__init__.py"))
p = importlib.util.module_from_spec(_spec)
sys.modules["prisma_plugin_sem_opus"] = p
_spec.loader.exec_module(p)


def _request(model: str) -> dict:
    return {"model": model, "max_tokens": 16000, "system": "s", "messages": [{"role": "user", "content": "oi"}],
            "output_config": {"effort": "medium"}}


class MiddlewareTests(unittest.TestCase):
    def test_opus_goes_to_sonnet(self):
        for model in ("claude-opus-5-5", "claude-opus-4-8", "Claude-Opus-5", "anthropic/claude-opus-4.8"):
            with self.subTest(model=model):
                req = _request(model)
                res = p._on_llm_request(request=req, original_request=req, model=model, platform="discord")
                self.assertEqual(res["request"]["model"], "claude-sonnet-5-5")
                self.assertEqual(res["source"], "prisma")
                # O resto do pedido segue igual, e o original não é alterado.
                self.assertEqual({k: v for k, v in res["request"].items() if k != "model"},
                                 {k: v for k, v in req.items() if k != "model"})
                self.assertEqual(req["model"], model)

    def test_other_models_pass_untouched(self):
        for model in ("claude-sonnet-5-5", "claude-haiku-5-5", "gpt-4o-transcribe", " claude-sonnet-5-5 "):
            with self.subTest(model=model):
                self.assertIsNone(p._on_llm_request(request=_request(model)))

    def test_odd_payloads_never_raise(self):
        self.assertIsNone(p._on_llm_request())
        self.assertIsNone(p._on_llm_request(request=None))
        self.assertIsNone(p._on_llm_request(request=["x"]))
        self.assertIsNone(p._on_llm_request(request={"messages": []}))
        self.assertIsNone(p._on_llm_request(request={"model": 5}))


class FakeCtx:
    def __init__(self, with_middleware: bool = True):
        self.middleware: list[tuple[str, object]] = []
        if with_middleware:
            self.register_middleware = lambda kind, cb: self.middleware.append((kind, cb))

    def register_tool(self, **_kw):
        pass

    def register_transcription_provider(self, _provider):
        pass

    def register_hook(self, _name, _cb):
        pass


class RegisterTests(unittest.TestCase):
    def _register(self, ctx):
        with mock.patch.object(p, "_start_resume"), mock.patch.object(p, "_start_usage"), \
             mock.patch.object(p, "_start_voice_sweep"), mock.patch.object(p, "_transcription_provider"):
            p.register(ctx)

    def test_middleware_is_registered(self):
        ctx = FakeCtx()
        self._register(ctx)
        self.assertEqual(ctx.middleware, [("llm_request", p._on_llm_request)])

    def test_hermes_without_middleware_still_loads(self):
        self._register(FakeCtx(with_middleware=False))  # não levanta


if __name__ == "__main__":
    unittest.main()
