import argparse
import getpass
import json
from pathlib import Path
from typing import Any

from backend.core.config import Config

from .chat import chat_completion, generate_answer
from .client import client as client_litellm
from .fallbacks import delete_fallbacks, get_fallbacks, set_fallbacks
from .models import (
    add_model,
    delete_model,
    info_models,
    rename_model,
    update_model_api_key,
)
from .spend import get_model_token_usage


def _print_json(data: Any) -> None:
    print(json.dumps(data, ensure_ascii=False, indent=2))


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Prueba desde Python las operaciones de LiteLLM.")
    commands = parser.add_subparsers(dest="command", required=True)

    commands.add_parser("health", help="Comprueba que LiteLLM esté disponible.")

    models = commands.add_parser("models", help="Consulta y administra modelos.")
    model_commands = models.add_subparsers(dest="model_action", required=True)
    model_commands.add_parser("list", help="Lista los modelos configurados.")

    add_model_command = model_commands.add_parser("add", help="Registra un modelo dinámico.")
    add_model_command.add_argument("internal_name")
    add_model_command.add_argument("external_name")

    rename_model_command = model_commands.add_parser("rename", help="Renombra un modelo dinámico.")
    rename_model_command.add_argument("model_id")
    rename_model_command.add_argument("new_name")

    update_key_command = model_commands.add_parser(
        "update-key",
        help="Actualiza la API key de un modelo dinámico.",
    )
    update_key_command.add_argument("model_id")

    delete_model_command = model_commands.add_parser(
        "delete",
        help="Elimina un modelo dinámico.",
    )
    delete_model_command.add_argument("model_id")
    delete_model_command.add_argument(
        "--confirm",
        action="store_true",
        help="Confirma la eliminación.",
    )

    chat = commands.add_parser("chat", help="Envía una petición de chat.")
    chat.add_argument("prompt", help="Texto que se enviará al modelo.")
    chat.add_argument("--model", help="Alias del modelo; por defecto usa MODEL_LLM.")
    chat.add_argument("--temperature", type=float, default=0)
    chat.add_argument("--max-tokens", type=int, default=500)
    chat.add_argument("--timeout", type=int, default=180)
    chat.add_argument(
        "--response-format",
        help='Formato JSON, por ejemplo \'{"type":"json_object"}\'.',
    )

    answer = commands.add_parser("answer", help="Genera una respuesta RAG con documentos.")
    answer.add_argument("question")
    answer.add_argument(
        "--documents-file",
        type=Path,
        required=True,
        help="Archivo JSON con una lista de documentos.",
    )

    fallbacks = commands.add_parser("fallbacks", help="Consulta y administra fallbacks.")
    fallback_commands = fallbacks.add_subparsers(dest="fallback_action", required=True)

    get_fallbacks_command = fallback_commands.add_parser("get", help="Lista los fallbacks.")
    get_fallbacks_command.add_argument("model", help="Alias del modelo.")
    get_fallbacks_command.add_argument(
        "--type",
        dest="fallback_type",
        choices=("general", "context_window", "content_policy"),
        default="general",
    )

    set_fallbacks_command = fallback_commands.add_parser("set", help="Configura fallbacks.")
    set_fallbacks_command.add_argument("model", help="Alias del modelo principal.")
    set_fallbacks_command.add_argument("fallback_models", nargs="+", help="Modelos de respaldo.")
    set_fallbacks_command.add_argument(
        "--type",
        dest="fallback_type",
        choices=("general", "context_window", "content_policy"),
        default="general",
    )

    delete_fallbacks_command = fallback_commands.add_parser(
        "delete",
        help="Elimina los fallbacks de un modelo.",
    )
    delete_fallbacks_command.add_argument("model", help="Alias del modelo.")
    delete_fallbacks_command.add_argument(
        "--type",
        dest="fallback_type",
        choices=("general", "context_window", "content_policy"),
        default="general",
    )
    delete_fallbacks_command.add_argument(
        "--confirm",
        action="store_true",
        help="Confirma la eliminación.",
    )

    spend = commands.add_parser("spend", help="Consulta el consumo de un modelo.")
    spend.add_argument("model", help="Alias del modelo.")
    spend.add_argument("--start-date", required=True, help="Fecha inicial (YYYY-MM-DD).")
    spend.add_argument(
        "--end-date",
        required=True,
        help="Fecha final exclusiva (YYYY-MM-DD); usa mañana para incluir hoy.",
    )

    return parser


def main() -> None:
    parser = _build_parser()
    args = parser.parse_args()

    match args.command:
        case "health":
            response = client_litellm.requests(
                method="GET",
                endpoint="/health/liveliness",
            )
            print(f"LiteLLM disponible (HTTP {response.status_code})")
        case "models":
            match args.model_action:
                case "list":
                    _print_json(info_models())
                case "add":
                    api_key = getpass.getpass("API key del proveedor: ")
                    if not api_key:
                        parser.error("La API key no puede estar vacía.")
                    add_model(args.internal_name, args.external_name, api_key)
                    print("Modelo agregado.")
                case "rename":
                    _print_json(rename_model(args.model_id, args.new_name))
                case "update-key":
                    api_key = getpass.getpass("Nueva API key del proveedor: ")
                    if not api_key:
                        parser.error("La API key no puede estar vacía.")
                    update_model_api_key(args.model_id, api_key)
                    print("API key actualizada.")
                case "delete":
                    if not args.confirm:
                        parser.error("La eliminación requiere --confirm.")
                    delete_model(args.model_id)
                    print("Modelo eliminado.")
                case _:
                    parser.error(f"Acción de modelos desconocida: {args.model_action}")
        case "chat":
            response_format = None
            if args.response_format:
                try:
                    response_format = json.loads(args.response_format)
                except json.JSONDecodeError as error:
                    parser.error(f"--response-format debe ser JSON válido: {error}")
                if not isinstance(response_format, dict):
                    parser.error("--response-format debe ser un objeto JSON.")

            print(
                chat_completion(
                    Config.from_env(),
                    args.prompt,
                    model=args.model,
                    temperature=args.temperature,
                    max_tokens=args.max_tokens,
                    timeout=args.timeout,
                    response_format=response_format,
                )
            )
        case "answer":
            documents = json.loads(args.documents_file.read_text(encoding="utf-8"))
            if not isinstance(documents, list) or not all(
                isinstance(document, dict) for document in documents
            ):
                parser.error("--documents-file debe contener una lista de objetos JSON.")
            print(generate_answer(Config.from_env(), args.question, documents))
        case "fallbacks":
            match args.fallback_action:
                case "get":
                    _print_json(get_fallbacks(args.model, fallback_type=args.fallback_type))
                case "set":
                    _print_json(
                        set_fallbacks(
                            args.model,
                            args.fallback_models,
                            fallback_type=args.fallback_type,
                        )
                    )
                case "delete":
                    if not args.confirm:
                        parser.error("La eliminación requiere --confirm.")
                    delete_fallbacks(args.model, fallback_type=args.fallback_type)
                    print("Fallbacks eliminados.")
                case _:
                    parser.error(f"Acción de fallbacks desconocida: {args.fallback_action}")
        case "spend":
            _print_json(
                get_model_token_usage(
                    args.model,
                    args.start_date,
                    args.end_date,
                )
            )
        case _:
            parser.error(f"Comando desconocido: {args.command}")


if __name__ == "__main__":
    main()
