"""Testes offline da P45 (plugin 0.26.0): o 400 de créditos da Anthropic leva as auxiliares para a reserva.

Rodar a partir da raiz do repositório:
    python -m unittest discover -s hermes/plugin-prisma -p "test_*.py" -v
"""
from __future__ import annotations

import importlib.util
import sys
import types
import unittest
from pathlib import Path
from unittest import mock

_spec = importlib.util.spec_from_file_location("prisma_plugin_p45", Path(__file__).with_name("__init__.py"))
p = importlib.util.module_from_spec(_spec)
sys.modules["prisma_plugin_p45"] = p
_spec.loader.exec_module(p)

CREDIT_MSG = ("Error code: 400 - {'type': 'error', 'error': {'type': 'invalid_request_error', 'message': "
              "'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to "
              "upgrade or purchase credits.'}, 'request_id': 'req_x'}")


class ApiError(Exception):
    def __init__(self, status_code, message):
        super().__init__(message)
        self.status_code = status_code


def _fake_aux() -> types.ModuleType:
    """Imita o agent.auxiliary_client do Hermes 0.23: checagem por código e tupla com a função original."""
    aux = types.ModuleType("fake_auxiliary_client")
    exec(  # noqa: S102 — código fixo do teste
        "def _is_auth_error(exc):\n"
        "    return getattr(exc, 'status_code', None) == 401\n"
        "def _is_payment_error(exc):\n"
        "    status = getattr(exc, 'status_code', None)\n"
        "    return status == 402 or (status in {403, 404, 429, None} and 'credits' in str(exc).lower())\n"
        "_FALLBACK_REASONS = ((_is_auth_error, 'auth error'), (_is_payment_error, 'payment error'))\n"
        "def _credential_rung_accepts(exc):\n"
        "    return _is_auth_error(exc) or _is_payment_error(exc)\n"
        "def fallback_reason(exc):\n"
        "    return next((label for pred, label in _FALLBACK_REASONS if pred(exc)), None)\n",
        aux.__dict__,
    )
    return aux


class CreditDetectionTests(unittest.TestCase):
    def test_anthropic_credit_400_is_detected(self):
        self.assertTrue(p._is_credit_400(ApiError(400, CREDIT_MSG)))

    def test_other_errors_are_not(self):
        for exc in (ApiError(400, "max_tokens: too large"), ApiError(401, CREDIT_MSG), ApiError(500, CREDIT_MSG),
                    ApiError(None, CREDIT_MSG), Exception(CREDIT_MSG)):
            with self.subTest(exc=exc.__class__.__name__, status=getattr(exc, "status_code", None)):
                self.assertFalse(p._is_credit_400(exc))

    def test_odd_exception_never_raises(self):
        class Bad(Exception):
            status_code = 400

            def __str__(self):
                raise RuntimeError("sem texto")

        self.assertFalse(p._is_credit_400(Bad()))


class PatchTests(unittest.TestCase):
    def test_hermes_misses_the_400_before_the_patch(self):
        aux = _fake_aux()
        self.assertIsNone(aux.fallback_reason(ApiError(400, CREDIT_MSG)))

    def test_patch_sends_the_400_to_the_fallback(self):
        aux = _fake_aux()
        orig = aux._is_payment_error
        self.assertTrue(p._patch_aux_credit_400(aux))
        err = ApiError(400, CREDIT_MSG)
        self.assertEqual(aux.fallback_reason(err), "payment error")  # tupla refeita
        self.assertTrue(aux._credential_rung_accepts(err))  # busca pelo nome na hora da chamada
        self.assertIs(aux._is_payment_error.__wrapped__, orig)
        self.assertEqual([label for _, label in aux._FALLBACK_REASONS], ["auth error", "payment error"])

    def test_what_hermes_already_knew_stays_the_same(self):
        aux = _fake_aux()
        p._patch_aux_credit_400(aux)
        self.assertTrue(aux._is_payment_error(ApiError(402, "payment required")))
        self.assertTrue(aux._is_payment_error(ApiError(429, "no credits left")))
        self.assertFalse(aux._is_payment_error(ApiError(400, "max_tokens: too large")))
        self.assertFalse(aux._is_payment_error(ApiError(500, "overloaded")))
        self.assertEqual(aux.fallback_reason(ApiError(401, "invalid x-api-key")), "auth error")

    def test_patch_is_idempotent(self):
        aux = _fake_aux()
        self.assertTrue(p._patch_aux_credit_400(aux))
        first, reasons = aux._is_payment_error, aux._FALLBACK_REASONS
        self.assertTrue(p._patch_aux_credit_400(aux))
        self.assertIs(aux._is_payment_error, first)
        self.assertIs(aux._FALLBACK_REASONS, reasons)

    def test_other_hermes_versions_are_left_alone(self):
        for aux in (types.ModuleType("vazio"), types.SimpleNamespace(_is_payment_error=lambda e: False,
                                                                     _FALLBACK_REASONS=[])):
            with self.subTest(aux=aux):
                self.assertFalse(p._patch_aux_credit_400(aux))

    def test_without_hermes_never_raises(self):
        with mock.patch.object(p.importlib, "import_module", side_effect=ImportError("agent")):
            self.assertFalse(p._patch_aux_credit_400())


class RegisterTests(unittest.TestCase):
    def test_register_applies_the_patch(self):
        ctx = types.SimpleNamespace(register_tool=lambda **_kw: None,
                                    register_transcription_provider=lambda _p: None,
                                    register_hook=lambda _n, _cb: None,
                                    register_middleware=lambda _k, _cb: None)
        with mock.patch.object(p, "_start_resume"), mock.patch.object(p, "_start_usage"), \
             mock.patch.object(p, "_start_voice_sweep"), mock.patch.object(p, "_transcription_provider"), \
             mock.patch.object(p, "_patch_aux_credit_400") as patch:
            p.register(ctx)
        patch.assert_called_once_with()


class ManifestTests(unittest.TestCase):
    """O Hermes não carrega o plugin se o plugin.yaml não for YAML válido (aconteceu na 0.26.0: aspas duplas
    dentro da descrição entre aspas duplas)."""

    def test_plugin_yaml_valido(self):
        texto = Path(__file__).with_name("plugin.yaml").read_text(encoding="utf-8")
        try:
            import yaml  # o Hermes tem; fora do contêiner pode faltar
        except ImportError:
            yaml = None
        if yaml is not None:
            dados = yaml.safe_load(texto)
            self.assertEqual(dados["name"], "prisma")
            self.assertIn("P45", dados["description"])
            return
        # Sem PyYAML: confere o erro mais provável, aspas duplas soltas num valor entre aspas duplas.
        for n, linha in enumerate(texto.splitlines(), 1):
            chave, sep, valor = linha.partition(": ")
            valor = valor.strip()
            if sep and not chave.startswith((" ", "-")) and valor.startswith('"'):
                miolo = valor[1:-1].replace('\\\\', "").replace('\\"', "")
                self.assertTrue(valor.endswith('"') and '"' not in miolo, f"plugin.yaml linha {n}: aspas duplas soltas")


if __name__ == "__main__":
    unittest.main()
