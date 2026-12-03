from typing import Any

import requests
from backend.core.config import Config


class ClientLiteLLM:
    def __init__(self, config: Config):
        self.base_url = config.litellm_url.rstrip("/")
        self.headers = {"Content-Type": "application/json"}
        if config.litellm_master_key:
            self.headers["Authorization"] = f"Bearer {config.litellm_master_key}"

    def _validate_method(self, method: str) -> None:
        valid_methods = {"GET", "POST", "PUT", "DELETE", "PATCH"}
        if method.upper() not in valid_methods:
            raise ValueError(f"Invalid HTTP method: {method}. Must be one of {valid_methods}")

    def requests(
        self,
        method: str,
        endpoint: str,
        **kwargs: Any,
    ) -> requests.Response:
        self._validate_method(method)

        url = f"{self.base_url}/{endpoint.lstrip('/')}"
        kwargs.setdefault("headers", self.headers)
        kwargs.setdefault("timeout", 30)

        response = requests.request(method.upper(), url, **kwargs)
        response.raise_for_status()

        return response


client = ClientLiteLLM(config=Config.from_env())
