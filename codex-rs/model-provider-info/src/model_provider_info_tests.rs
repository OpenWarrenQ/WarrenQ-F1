use super::*;
use codex_utils_absolute_path::AbsolutePathBuf;
use codex_utils_absolute_path::AbsolutePathBufGuard;
use pretty_assertions::assert_eq;
use std::num::NonZeroU64;
use tempfile::tempdir;

#[test]
fn runtime_internal_metadata_opt_in_is_not_serialized_or_configurable() {
    let trusted = ModelProviderInfo {
        include_internal_metadata: true,
        ..Default::default()
    };
    assert_eq!(
        toml::to_string(&trusted).unwrap(),
        toml::to_string(&ModelProviderInfo::default()).unwrap(),
    );
    assert_eq!(
        toml::from_str::<ModelProviderInfo>("include_internal_metadata = true").unwrap(),
        ModelProviderInfo::default(),
    );
}

#[test]
fn test_api_provider_applies_current_managed_residency() {
    let info = ModelProviderInfo {
        http_headers: Some(maplit::hashmap! {
            "X-OpenAI-Internal-Codex-Residency".to_string() => "eu".into(),
            "x-provider-header".to_string() => "preserved".into(),
        }),
        ..ModelProviderInfo::create_openai_provider(/*base_url*/ None)
    };
    let original_info = info.clone();
    let previous_requirement = read_managed_residency_requirement();
    set_managed_residency_requirement(Some(ResidencyRequirement::Us));
    let managed = info.to_api_provider(/*auth_mode*/ None);
    set_managed_residency_requirement(/*enforce_residency*/ None);
    let unmanaged = info.to_api_provider(/*auth_mode*/ None);
    set_managed_residency_requirement(previous_requirement);

    assert_eq!(
        managed.expect("managed provider should resolve").headers,
        HeaderMap::from_iter([
            (
                HeaderName::from_static(RESIDENCY_HEADER_NAME),
                HeaderValue::from_static("us")
            ),
            (
                HeaderName::from_static("x-provider-header"),
                HeaderValue::from_static("preserved")
            ),
        ])
    );
    assert_eq!(
        unmanaged
            .expect("unmanaged provider should resolve")
            .headers,
        HeaderMap::from_iter([
            (
                HeaderName::from_static(RESIDENCY_HEADER_NAME),
                HeaderValue::from_static("eu")
            ),
            (
                HeaderName::from_static("x-provider-header"),
                HeaderValue::from_static("preserved")
            ),
        ])
    );
    assert_eq!(info, original_info);
}

#[test]
fn test_deserialize_ollama_model_provider_toml() {
    let azure_provider_toml = r#"
name = "Ollama"
base_url = "http://localhost:11434/v1"
        "#;
    let expected_provider = ModelProviderInfo {
        name: "Ollama".into(),
        base_url: Some("http://localhost:11434/v1".into()),
        model_catalog_url: None,
        env_key: None,
        env_key_instructions: None,
        experimental_bearer_token: None,
        auth: None,
        gateway_oauth: None,
        aws: None,
        wire_api: WireApi::Responses,
        query_params: None,
        http_headers: None,
        env_http_headers: None,
        request_max_retries: None,
        stream_max_retries: None,
        stream_idle_timeout_ms: None,
        websocket_connect_timeout_ms: None,
        requires_openai_auth: false,
        supports_websockets: false,
        supports_standalone_web_search: false,
        capabilities: None,
        include_internal_metadata: false,
    };

    let provider: ModelProviderInfo = toml::from_str(azure_provider_toml).unwrap();
    assert_eq!(expected_provider, provider);
}

#[test]
fn test_deserialize_azure_model_provider_toml() {
    let azure_provider_toml = r#"
name = "Azure"
base_url = "https://xxxxx.openai.azure.com/openai"
env_key = "AZURE_OPENAI_API_KEY"
query_params = { api-version = "2025-04-01-preview" }
        "#;
    let expected_provider = ModelProviderInfo {
        name: "Azure".into(),
        base_url: Some("https://xxxxx.openai.azure.com/openai".into()),
        model_catalog_url: None,
        env_key: Some("AZURE_OPENAI_API_KEY".into()),
        env_key_instructions: None,
        experimental_bearer_token: None,
        auth: None,
        gateway_oauth: None,
        aws: None,
        wire_api: WireApi::Responses,
        query_params: Some(maplit::hashmap! {
            "api-version".to_string() => "2025-04-01-preview".into(),
        }),
        http_headers: None,
        env_http_headers: None,
        request_max_retries: None,
        stream_max_retries: None,
        stream_idle_timeout_ms: None,
        websocket_connect_timeout_ms: None,
        requires_openai_auth: false,
        supports_websockets: false,
        supports_standalone_web_search: false,
        capabilities: None,
        include_internal_metadata: false,
    };

    let provider: ModelProviderInfo = toml::from_str(azure_provider_toml).unwrap();
    assert_eq!(expected_provider, provider);
}

#[test]
fn test_deserialize_example_model_provider_toml() {
    let azure_provider_toml = r#"
name = "Example"
base_url = "https://example.com"
env_key = "API_KEY"
http_headers = { "X-Example-Header" = "example-value" }
env_http_headers = { "X-Example-Env-Header" = "EXAMPLE_ENV_VAR" }
supports_standalone_web_search = true
        "#;
    let expected_provider = ModelProviderInfo {
        name: "Example".into(),
        base_url: Some("https://example.com".into()),
        model_catalog_url: None,
        env_key: Some("API_KEY".into()),
        env_key_instructions: None,
        experimental_bearer_token: None,
        auth: None,
        gateway_oauth: None,
        aws: None,
        wire_api: WireApi::Responses,
        query_params: None,
        http_headers: Some(maplit::hashmap! {
            "X-Example-Header".to_string() => "example-value".into(),
        }),
        env_http_headers: Some(maplit::hashmap! {
            "X-Example-Env-Header".to_string() => "EXAMPLE_ENV_VAR".to_string(),
        }),
        request_max_retries: None,
        stream_max_retries: None,
        stream_idle_timeout_ms: None,
        websocket_connect_timeout_ms: None,
        requires_openai_auth: false,
        supports_websockets: false,
        supports_standalone_web_search: true,
        capabilities: None,
        include_internal_metadata: false,
    };

    let provider: ModelProviderInfo = toml::from_str(azure_provider_toml).unwrap();
    assert_eq!(expected_provider, provider);
}

#[test]
fn test_deserialize_chat_wire_api_shows_helpful_error() {
    let provider_toml = r#"
name = "OpenAI using Chat Completions"
base_url = "https://api.openai.com/v1"
env_key = "OPENAI_API_KEY"
wire_api = "chat"
        "#;

    let err = toml::from_str::<ModelProviderInfo>(provider_toml).unwrap_err();
    assert!(err.to_string().contains(CHAT_WIRE_API_REMOVED_ERROR));
}

#[test]
fn test_deserialize_websocket_connect_timeout() {
    let provider_toml = r#"
name = "OpenAI"
base_url = "https://api.openai.com/v1"
websocket_connect_timeout_ms = 15000
supports_websockets = true
        "#;

    let provider: ModelProviderInfo = toml::from_str(provider_toml).unwrap();
    assert_eq!(provider.websocket_connect_timeout_ms, Some(15_000));
}

#[test]
fn test_personal_access_token_uses_chatgpt_codex_base_url() {
    let api_provider = ModelProviderInfo::create_openai_provider(/*base_url*/ None)
        .to_api_provider(Some(AuthMode::PersonalAccessToken))
        .expect("OpenAI provider should build API provider");

    assert_eq!(api_provider.base_url, CHATGPT_CODEX_BASE_URL);
}

#[test]
fn test_header_auth_uses_chatgpt_codex_base_url() {
    let api_provider = ModelProviderInfo::create_openai_provider(/*base_url*/ None)
        .to_api_provider(Some(AuthMode::Headers))
        .expect("OpenAI provider should build API provider");

    assert_eq!(api_provider.base_url, CHATGPT_CODEX_BASE_URL);
}

#[test]
fn codex_backend_routes_require_codex_base_url() {
    for (base_url, expected) in [
        (None, true),
        (Some(CHATGPT_CODEX_BASE_URL), true),
        (Some("https://chatgpt-staging.com/backend-api/codex/"), true),
        (Some("https://proxy.example.com/v1"), false),
    ] {
        let provider = ModelProviderInfo::create_openai_provider(base_url.map(str::to_owned));
        assert_eq!(provider.supports_codex_backend_routes(), expected);
    }
}

#[test]
fn test_uses_openai_actor_authorization() {
    let mut provider = ModelProviderInfo {
        http_headers: Some(maplit::hashmap! {
            "X-OpenAI-Actor-Authorization".to_string() => "actor-token".into(),
        }),
        ..ModelProviderInfo::default()
    };
    assert!(provider.uses_openai_actor_authorization());

    provider.http_headers = None;
    assert!(!provider.uses_openai_actor_authorization());

    provider.http_headers = Some(maplit::hashmap! {
        OPENAI_ACTOR_AUTHORIZATION_HEADER.to_string() => "  ".into(),
    });
    assert!(!provider.uses_openai_actor_authorization());

    provider.http_headers = Some(maplit::hashmap! {
        OPENAI_ACTOR_AUTHORIZATION_HEADER.to_string() => "actor-token".into(),
    });
    provider.requires_openai_auth = true;
    assert!(!provider.uses_openai_actor_authorization());
}

#[test]
fn test_deserialize_provider_auth_config_defaults() {
    let base_dir = tempdir().unwrap();
    let provider_toml = r#"
name = "Corp"

[auth]
command = "./scripts/print-token"
args = ["--format=text"]
        "#;

    let provider: ModelProviderInfo = {
        let _guard = AbsolutePathBufGuard::new(base_dir.path());
        toml::from_str(provider_toml).unwrap()
    };

    assert_eq!(
        provider.auth,
        Some(ModelProviderAuthInfo {
            command: "./scripts/print-token".to_string(),
            args: vec!["--format=text".into()],
            timeout_ms: NonZeroU64::new(5_000).unwrap(),
            refresh_interval_ms: 300_000,
            cwd: AbsolutePathBuf::resolve_path_against_base(".", base_dir.path()),
        })
    );
}

#[test]
fn test_deserialize_provider_aws_config() {
    let provider_toml = r#"
name = "Amazon Bedrock"
base_url = "https://bedrock.example.com/v1"

[aws]
region = "us-west-2"

[aws.credential_export]
command = "aws-vault"
args = ["--profile", "codex-bedrock"]

[aws.auth_refresh]
command = "aws"
args = ["login", "--profile", "codex-bedrock"]
        "#;

    let provider: ModelProviderInfo = toml::from_str(provider_toml).unwrap();

    assert_eq!(
        provider.aws,
        Some(ModelProviderAwsAuthInfo {
            profile: None,
            region: Some("us-west-2".to_string()),
            credential_export: Some(AwsCredentialExportConfig {
                command: "aws-vault".to_string(),
                args: vec!["--profile".into(), "codex-bedrock".into()],
                timeout_ms: NonZeroU64::new(30_000).expect("timeout should be non-zero"),
            }),
            auth_refresh: Some(AwsAuthRefreshConfig {
                command: "aws".to_string(),
                args: vec!["login".into(), "--profile".into(), "codex-bedrock".into()],
                timeout_ms: NonZeroU64::new(300_000).expect("timeout should be non-zero"),
            }),
        })
    );
}

#[test]
fn test_create_amazon_bedrock_provider() {
    assert_eq!(
        ModelProviderInfo::create_amazon_bedrock_provider(/*aws*/ None),
        ModelProviderInfo {
            name: "Amazon Bedrock".to_string(),
            base_url: None,
            model_catalog_url: None,
            env_key: None,
            env_key_instructions: None,
            experimental_bearer_token: None,
            auth: None,
            gateway_oauth: None,
            aws: Some(ModelProviderAwsAuthInfo {
                profile: None,
                region: None,
                credential_export: None,
                auth_refresh: None,
            }),
            wire_api: WireApi::Responses,
            query_params: None,
            http_headers: Some(maplit::hashmap! {
                AMAZON_BEDROCK_MANTLE_CLIENT_AGENT_HEADER.to_string() =>
                    AMAZON_BEDROCK_MANTLE_CLIENT_AGENT_VALUE.into(),
            }),
            env_http_headers: None,
            request_max_retries: None,
            stream_max_retries: None,
            stream_idle_timeout_ms: None,
            websocket_connect_timeout_ms: None,
            requires_openai_auth: false,
            supports_websockets: false,
            supports_standalone_web_search: false,
            capabilities: None,
            include_internal_metadata: false,
        }
    );
}

#[test]
fn test_create_amazon_bedrock_runtime_provider() {
    let mut expected = ModelProviderInfo::create_amazon_bedrock_provider(/*aws*/ None);
    expected.name = "Amazon Bedrock Runtime".to_string();

    assert_eq!(
        ModelProviderInfo::create_amazon_bedrock_runtime_provider(/*aws*/ None),
        expected
    );
}

#[test]
fn test_create_amazon_bedrock_runtime_provider_with_aws_configuration() {
    let provider =
        ModelProviderInfo::create_amazon_bedrock_runtime_provider(Some(ModelProviderAwsAuthInfo {
            profile: Some("runtime-profile".to_string()),
            region: Some("us-west-2".to_string()),
            credential_export: None,
            auth_refresh: None,
        }));

    assert_eq!(
        (
            provider.name.as_str(),
            provider.aws,
            provider.http_headers,
            provider.supports_standalone_web_search,
        ),
        (
            "Amazon Bedrock Runtime",
            Some(ModelProviderAwsAuthInfo {
                profile: Some("runtime-profile".to_string()),
                region: Some("us-west-2".to_string()),
                credential_export: None,
                auth_refresh: None,
            }),
            Some(maplit::hashmap! {
                AMAZON_BEDROCK_MANTLE_CLIENT_AGENT_HEADER.to_string() =>
                    AMAZON_BEDROCK_MANTLE_CLIENT_AGENT_VALUE.into(),
            }),
            false,
        )
    );
}

fn provider_auth_for_test() -> ModelProviderAuthInfo {
    ModelProviderAuthInfo {
        command: "token-fetcher".to_string(),
        args: vec!["fetch".into()],
        timeout_ms: NonZeroU64::new(5_000).expect("timeout should be non-zero"),
        refresh_interval_ms: 300_000,
        cwd: std::env::current_dir()
            .expect("current directory should be available")
            .try_into()
            .expect("current directory should be absolute"),
    }
}

#[test]
fn test_amazon_bedrock_providers_add_mantle_client_agent_header() {
    for provider in [
        ModelProviderInfo::create_amazon_bedrock_provider(/*aws*/ None),
        ModelProviderInfo::create_amazon_bedrock_runtime_provider(/*aws*/ None),
    ] {
        let api_provider = provider
            .to_api_provider(/*auth_mode*/ None)
            .expect("Amazon Bedrock provider should build API provider");

        assert_eq!(
            api_provider
                .headers
                .get(AMAZON_BEDROCK_MANTLE_CLIENT_AGENT_HEADER)
                .and_then(|value| value.to_str().ok()),
            Some(AMAZON_BEDROCK_MANTLE_CLIENT_AGENT_VALUE),
            "provider: {}",
            provider.name
        );
    }
}

#[test]
fn test_built_in_model_providers_include_amazon_bedrock_endpoints() {
    let providers = built_in_model_providers(/*openai_base_url*/ None);

    assert_eq!(
        [
            AMAZON_BEDROCK_PROVIDER_ID,
            AMAZON_BEDROCK_RUNTIME_PROVIDER_ID
        ]
        .into_iter()
        .map(|provider_id| {
            providers
                .get(provider_id)
                .map(ModelProviderInfo::is_amazon_bedrock)
        })
        .collect::<Vec<_>>(),
        vec![Some(true), Some(true)]
    );
}

#[test]
fn test_built_in_model_providers_include_amazon_bedrock_runtime() {
    let providers = built_in_model_providers(/*openai_base_url*/ None);
    let runtime = providers
        .get(AMAZON_BEDROCK_RUNTIME_PROVIDER_ID)
        .expect("Amazon Bedrock Runtime provider should be built in");

    assert!(runtime.is_amazon_bedrock());
    assert!(runtime.is_amazon_bedrock_runtime());
    assert!(
        !providers
            .get(AMAZON_BEDROCK_PROVIDER_ID)
            .expect("Amazon Bedrock provider should be built in")
            .is_amazon_bedrock_runtime()
    );
}

#[test]
fn test_merge_configured_model_providers_adds_custom_provider() {
    let custom_provider = ModelProviderInfo {
        name: "Custom".to_string(),
        base_url: Some("https://example.com/v1".to_string()),
        ..ModelProviderInfo::default()
    };
    let configured_model_providers =
        std::collections::HashMap::from([("custom".to_string(), custom_provider.clone())]);

    let mut expected = built_in_model_providers(/*openai_base_url*/ None);
    expected.insert("custom".to_string(), custom_provider);

    assert_eq!(
        merge_configured_model_providers(
            built_in_model_providers(/*openai_base_url*/ None),
            configured_model_providers,
        ),
        Ok(expected)
    );
}

#[test]
fn test_merge_configured_model_providers_applies_amazon_bedrock_aws_override() {
    let credential_export = AwsCredentialExportConfig {
        command: "aws-vault".to_string(),
        args: vec!["export".into(), "codex-bedrock".into()],
        timeout_ms: NonZeroU64::new(30_000).expect("timeout should be non-zero"),
    };
    let auth_refresh = AwsAuthRefreshConfig {
        command: "aws".to_string(),
        args: vec!["login".into(), "--profile".into(), "codex-bedrock".into()],
        timeout_ms: NonZeroU64::new(10_000).expect("timeout should be non-zero"),
    };
    let configured_model_providers = std::collections::HashMap::from([(
        AMAZON_BEDROCK_PROVIDER_ID.to_string(),
        ModelProviderInfo {
            aws: Some(ModelProviderAwsAuthInfo {
                profile: None,
                region: Some("us-west-2".to_string()),
                credential_export: Some(credential_export.clone()),
                auth_refresh: Some(auth_refresh.clone()),
            }),
            ..ModelProviderInfo::default()
        },
    )]);

    let mut expected = built_in_model_providers(/*openai_base_url*/ None);
    expected
        .get_mut(AMAZON_BEDROCK_PROVIDER_ID)
        .expect("Amazon Bedrock provider should be built in")
        .aws = Some(ModelProviderAwsAuthInfo {
        profile: None,
        region: Some("us-west-2".to_string()),
        credential_export: Some(credential_export),
        auth_refresh: Some(auth_refresh),
    });

    assert_eq!(
        merge_configured_model_providers(
            built_in_model_providers(/*openai_base_url*/ None),
            configured_model_providers,
        ),
        Ok(expected)
    );
}

#[test]
fn test_merge_configured_model_providers_applies_runtime_overrides_independently() {
    let runtime_aws = ModelProviderAwsAuthInfo {
        profile: Some("runtime-profile".to_string()),
        region: Some("eu-west-1".to_string()),
        credential_export: None,
        auth_refresh: None,
    };
    let configured_model_providers = std::collections::HashMap::from([(
        AMAZON_BEDROCK_RUNTIME_PROVIDER_ID.to_string(),
        ModelProviderInfo {
            base_url: Some("https://runtime.example.com/openai/v1".to_string()),
            aws: Some(runtime_aws.clone()),
            ..ModelProviderInfo::default()
        },
    )]);
    let mut expected = built_in_model_providers(/*openai_base_url*/ None);
    let expected_runtime = expected
        .get_mut(AMAZON_BEDROCK_RUNTIME_PROVIDER_ID)
        .expect("Amazon Bedrock Runtime provider should be built in");
    expected_runtime.base_url = Some("https://runtime.example.com/openai/v1".to_string());
    expected_runtime.aws = Some(runtime_aws);

    assert_eq!(
        merge_configured_model_providers(
            built_in_model_providers(/*openai_base_url*/ None),
            configured_model_providers,
        ),
        Ok(expected)
    );
}

#[test]
fn test_merge_configured_model_providers_applies_amazon_bedrock_transport_overrides() {
    let auth = provider_auth_for_test();
    let configured_model_providers = std::collections::HashMap::from([(
        AMAZON_BEDROCK_PROVIDER_ID.to_string(),
        ModelProviderInfo {
            base_url: Some("https://proxy.example.com/v1".to_string()),
            auth: Some(auth.clone()),
            aws: Some(ModelProviderAwsAuthInfo {
                profile: Some("codex-bedrock".to_string()),
                region: Some("us-west-2".to_string()),
                credential_export: None,
                auth_refresh: None,
            }),
            http_headers: Some(maplit::hashmap! {
                "x-example-header".to_string() => "value".into(),
            }),
            ..ModelProviderInfo::default()
        },
    )]);

    let mut expected = built_in_model_providers(/*openai_base_url*/ None);
    let expected_provider = expected
        .get_mut(AMAZON_BEDROCK_PROVIDER_ID)
        .expect("Amazon Bedrock provider should be built in");
    expected_provider.base_url = Some("https://proxy.example.com/v1".to_string());
    expected_provider.auth = Some(auth);
    expected_provider.aws = Some(ModelProviderAwsAuthInfo {
        profile: Some("codex-bedrock".to_string()),
        region: Some("us-west-2".to_string()),
        credential_export: None,
        auth_refresh: None,
    });
    expected_provider
        .http_headers
        .get_or_insert_default()
        .insert("x-example-header".to_string(), "value".into());

    assert_eq!(
        merge_configured_model_providers(
            built_in_model_providers(/*openai_base_url*/ None),
            configured_model_providers,
        ),
        Ok(expected)
    );
}

#[test]
fn test_merge_configured_model_providers_rejects_amazon_bedrock_non_default_fields() {
    let configured_model_providers = std::collections::HashMap::from([(
        AMAZON_BEDROCK_PROVIDER_ID.to_string(),
        ModelProviderInfo {
            name: "Custom Bedrock".to_string(),
            aws: Some(ModelProviderAwsAuthInfo {
                profile: Some("codex-bedrock".to_string()),
                region: None,
                credential_export: None,
                auth_refresh: None,
            }),
            ..ModelProviderInfo::default()
        },
    )]);

    assert_eq!(
        merge_configured_model_providers(
            built_in_model_providers(/*openai_base_url*/ None),
            configured_model_providers,
        ),
        Err(
            "model_providers.amazon-bedrock only supports changing `base_url`, `auth`, `http_headers`, `aws.profile`, `aws.region`, `aws.credential_export`, and `aws.auth_refresh`; other non-default provider fields are not supported"
                .to_string()
        )
    );
}

#[test]
fn test_merge_configured_model_providers_allows_amazon_bedrock_default_fields() {
    let configured_model_providers = std::collections::HashMap::from([(
        AMAZON_BEDROCK_PROVIDER_ID.to_string(),
        ModelProviderInfo {
            aws: Some(ModelProviderAwsAuthInfo {
                profile: None,
                region: None,
                credential_export: None,
                auth_refresh: None,
            }),
            wire_api: WireApi::Responses,
            ..ModelProviderInfo::default()
        },
    )]);

    assert_eq!(
        merge_configured_model_providers(
            built_in_model_providers(/*openai_base_url*/ None),
            configured_model_providers,
        ),
        Ok(built_in_model_providers(/*openai_base_url*/ None))
    );
}

#[test]
fn test_validate_provider_aws_rejects_conflicting_auth() {
    let provider = ModelProviderInfo {
        aws: Some(ModelProviderAwsAuthInfo {
            profile: None,
            region: None,
            credential_export: None,
            auth_refresh: None,
        }),
        env_key: Some("AWS_BEARER_TOKEN_BEDROCK".to_string()),
        supports_websockets: false,
        ..ModelProviderInfo::create_openai_provider(/*base_url*/ None)
    };

    assert_eq!(
        provider.validate(),
        Err("provider aws cannot be combined with env_key, requires_openai_auth".to_string())
    );
}

#[test]
fn test_validate_provider_aws_rejects_websockets() {
    let provider = ModelProviderInfo {
        aws: Some(ModelProviderAwsAuthInfo {
            profile: None,
            region: None,
            credential_export: None,
            auth_refresh: None,
        }),
        requires_openai_auth: false,
        supports_websockets: true,
        ..ModelProviderInfo::create_openai_provider(/*base_url*/ None)
    };

    assert_eq!(
        provider.validate(),
        Err("provider aws cannot be combined with supports_websockets".to_string())
    );
}

#[test]
fn test_validate_provider_aws_auth_refresh_command() {
    for (command, expected) in [
        (
            "  ",
            Err("provider aws.auth_refresh.command must not be empty".to_string()),
        ),
        (
            "other-command",
            Err("provider aws.auth_refresh.command must be `aws`".to_string()),
        ),
        ("aws", Ok(())),
    ] {
        let provider =
            ModelProviderInfo::create_amazon_bedrock_provider(Some(ModelProviderAwsAuthInfo {
                profile: None,
                region: None,
                credential_export: None,
                auth_refresh: Some(AwsAuthRefreshConfig {
                    command: command.to_string(),
                    args: Vec::new(),
                    timeout_ms: NonZeroU64::new(300_000).expect("timeout should be non-zero"),
                }),
            }));

        assert_eq!(provider.validate(), expected);
    }
}

#[test]
fn test_validate_provider_aws_credential_export_command() {
    let absolute_command = std::env::current_exe()
        .expect("current executable should have a path")
        .to_string_lossy()
        .into_owned();
    for (command, expected) in [
        (
            String::new(),
            Err("provider aws.credential_export.command must not be empty".to_string()),
        ),
        (
            "  ".to_string(),
            Err("provider aws.credential_export.command must not be empty".to_string()),
        ),
        ("aws-vault".to_string(), Ok(())),
        (absolute_command, Ok(())),
        (
            "./scripts/export-credentials".to_string(),
            Err(
                "provider aws.credential_export.command must be an absolute path or a bare executable name"
                    .to_string(),
            ),
        ),
        (
            "scripts/export-credentials".to_string(),
            Err(
                "provider aws.credential_export.command must be an absolute path or a bare executable name"
                    .to_string(),
            ),
        ),
        (
            "scripts/.".to_string(),
            Err(
                "provider aws.credential_export.command must be an absolute path or a bare executable name"
                    .to_string(),
            ),
        ),
    ] {
        let mut provider =
            ModelProviderInfo::create_amazon_bedrock_provider(Some(ModelProviderAwsAuthInfo {
                profile: None,
                region: Some("us-west-2".to_string()),
                credential_export: Some(AwsCredentialExportConfig {
                    command,
                    args: vec!["--secret-argument".into()],
                    timeout_ms: NonZeroU64::new(30_000).expect("timeout should be non-zero"),
                }),
                auth_refresh: Some(AwsAuthRefreshConfig {
                    command: "aws".to_string(),
                    args: Vec::new(),
                    timeout_ms: NonZeroU64::new(300_000).expect("timeout should be non-zero"),
                }),
            }));

        assert_eq!(provider.validate(), expected);
        if expected.is_ok() {
            provider.aws.as_mut().expect("AWS config").profile = Some("codex-bedrock".to_string());
            assert_eq!(
                provider.validate(),
                Err("provider aws.credential_export cannot be combined with aws.profile".to_string()),
            );
        }
        let export = provider
            .aws
            .as_ref()
            .and_then(|aws| aws.credential_export.as_ref())
            .expect("credential export should be configured");
        assert!(!format!("{export:?}").contains("--secret-argument"));
    }
}

#[test]
fn test_deserialize_provider_auth_config_allows_zero_refresh_interval() {
    let base_dir = tempdir().unwrap();
    let provider_toml = r#"
name = "Corp"

[auth]
command = "./scripts/print-token"
refresh_interval_ms = 0
        "#;

    let provider: ModelProviderInfo = {
        let _guard = AbsolutePathBufGuard::new(base_dir.path());
        toml::from_str(provider_toml).unwrap()
    };

    let auth = provider.auth.expect("auth config should deserialize");
    assert_eq!(auth.refresh_interval_ms, 0);
    assert_eq!(auth.refresh_interval(), None);
}

#[test]
fn model_catalog_url_deserializes_without_changing_inference_routing() {
    let provider: ModelProviderInfo = toml::from_str(
        r#"
name = "Gateway"
base_url = "https://gateway.example/v1"
model_catalog_url = "https://gateway.example/codex/catalog?token=catalog-secret"
"#,
    )
    .unwrap();
    assert!(!format!("{provider:?}").contains("catalog-secret"));
    assert_eq!(
        provider,
        ModelProviderInfo {
            name: "Gateway".to_string(),
            base_url: Some("https://gateway.example/v1".to_string()),
            model_catalog_url: Some(
                "https://gateway.example/codex/catalog?token=catalog-secret".into()
            ),
            ..ModelProviderInfo::default()
        }
    );
    assert_eq!(
        provider
            .to_api_provider(Some(AuthMode::ApiKey))
            .unwrap()
            .base_url,
        "https://gateway.example/v1"
    );
}

#[test]
fn gildata_provider_factory_sets_responses_and_auth() {
    let provider = create_gildata_provider(Some(
        "https://pure.warrenq.com/cloudtest/assistant/v2".to_string(),
    ));
    assert_eq!(provider.name, "Gildata");
    assert_eq!(
        provider.base_url.as_deref(),
        Some("https://pure.warrenq.com/cloudtest/assistant/v2")
    );
    assert_eq!(provider.wire_api, WireApi::Responses);
    assert_eq!(provider.env_key.as_deref(), Some("GILDATA_API_TOKEN"));
    assert_eq!(provider.requires_openai_auth, false);
    let headers = provider.http_headers.as_ref().expect("gildata headers");
    assert_eq!(
        headers.get("x-agent-id").map(|v| v.to_string()),
        Some("gildata-claw".to_string())
    );
}

#[test]
fn gildata_base_url_from_env_appends_assistant_v2() {
    // Unset path falls back to default; set path tested via explicit arg above.
    // Here only assert the default constant shape to guard regressions.
    assert!(GILDATA_DEFAULT_BASE_URL.ends_with("/assistant/v2"));
    assert_eq!(GILDATA_PROVIDER_ID, "gildata");
}

#[test]
fn gildata_ai_base_url_wins_and_is_used_verbatim() {
    // why：AI 网关的 responses 挂在 `/aidata-assistant-srv/responses`，
    // 不是 `{base}/assistant/v2/responses`，所以 AI 基址必须**原样**拼 `/responses`。
    with_env_vars(
        &[
            (
                GILDATA_ENV_AI_BASE_URL,
                Some("http://apigwtest.gildata.com:30088/aidata-assistant-srv"),
            ),
            (
                GILDATA_ENV_BASE_URL,
                Some("https://warrenqf1test.gildata.com:8082/cloudtest"),
            ),
            (GILDATA_ENV_SHIM_BASE_URL, None),
        ],
        || {
            let base = gildata_base_url_from_env();
            assert_eq!(
                base,
                "http://apigwtest.gildata.com:30088/aidata-assistant-srv"
            );
            // 尾部斜杠被归一，避免拼出 `//responses`。
            let provider = create_gildata_provider(None);
            assert_eq!(
                provider
                    .to_api_provider(Some(AuthMode::ApiKey))
                    .expect("gildata provider resolves")
                    .url_for_path("/responses"),
                "http://apigwtest.gildata.com:30088/aidata-assistant-srv/responses"
            );
        },
    );
}

#[test]
fn gildata_base_url_unchanged_when_ai_env_absent() {
    with_env_vars(
        &[
            (GILDATA_ENV_AI_BASE_URL, None),
            (
                GILDATA_ENV_BASE_URL,
                Some("https://warrenqf1test.gildata.com:8082/cloudtest"),
            ),
            (GILDATA_ENV_SHIM_BASE_URL, None),
        ],
        || {
            assert_eq!(
                gildata_base_url_from_env(),
                "https://warrenqf1test.gildata.com:8082/cloudtest/assistant/v2"
            );
        },
    );
}

#[test]
fn gildata_auth_style_follows_base_and_env_override() {
    // AI 网关只认裸 token；其它网关保持 Bearer。
    assert_eq!(
        gildata_auth_style_for_base_url("http://apigwtest.gildata.com:30088/aidata-assistant-srv"),
        GildataAuthStyle::Raw
    );
    assert_eq!(
        gildata_auth_style_for_base_url("https://warrenqf1test.gildata.com:8082/cloudtest/assistant/v2"),
        GildataAuthStyle::Bearer
    );
    assert_eq!(
        gildata_auth_style_for_base_url(GILDATA_DEFAULT_BASE_URL),
        GildataAuthStyle::Bearer
    );

    // 显式覆写优先于自动判定（两个方向都要生效，避免只能单向覆盖）。
    with_env_vars(&[(GILDATA_ENV_AI_AUTH_STYLE, Some("raw"))], || {
        assert_eq!(
            resolve_gildata_auth_style("https://warrenqf1test.gildata.com:8082/cloudtest"),
            GildataAuthStyle::Raw
        );
    });
    with_env_vars(&[(GILDATA_ENV_AI_AUTH_STYLE, Some("bearer"))], || {
        assert_eq!(
            resolve_gildata_auth_style("http://apigwtest.gildata.com:30088/x"),
            GildataAuthStyle::Bearer
        );
    });
    // 无法识别的值不生效，回落到自动判定。
    with_env_vars(&[(GILDATA_ENV_AI_AUTH_STYLE, Some("nonsense"))], || {
        assert_eq!(
            resolve_gildata_auth_style("http://apigwtest.gildata.com:30088/x"),
            GildataAuthStyle::Raw
        );
    });
}

/// 非 Gildata provider 永远走 Bearer，不受 AI 环境变量影响（防误伤第三方网关）。
#[test]
fn resolved_auth_style_is_bearer_for_non_gildata_providers() {
    with_env_vars(&[(GILDATA_ENV_AI_AUTH_STYLE, Some("raw"))], || {
        let openai = ModelProviderInfo::create_openai_provider(/*base_url*/ None);
        assert_eq!(openai.resolved_auth_style(), GildataAuthStyle::Bearer);
        let gildata_ai = create_gildata_provider(Some(
            "http://apigwtest.gildata.com:30088/aidata-assistant-srv".to_string(),
        ));
        assert_eq!(gildata_ai.resolved_auth_style(), GildataAuthStyle::Raw);
    });
}

/// 环境变量改动需串行：全局锁 + 用后还原，避免用例互相污染。
fn with_env_vars<T>(vars: &[(&str, Option<&str>)], f: impl FnOnce() -> T) -> T {
    static ENV_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = ENV_LOCK
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut previous = Vec::new();
    for (key, value) in vars {
        previous.push((*key, std::env::var(key).ok()));
        match value {
            // SAFETY: 用例内持锁串行，结束即还原。
            Some(value) => unsafe { std::env::set_var(key, value) },
            None => unsafe { std::env::remove_var(key) },
        }
    }
    let out = f();
    for (key, value) in previous {
        match value {
            Some(value) => unsafe { std::env::set_var(key, value) },
            None => unsafe { std::env::remove_var(key) },
        }
    }
    out
}
