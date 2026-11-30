//! Gates access to the retained startup model catalog on current managed provider requirements.

use std::sync::Arc;

use codex_core::config::Config;
use codex_models_manager::manager::RefreshStrategy;
use codex_models_manager::manager::SharedModelsManager;
use codex_protocol::openai_models::ModelPreset;

use crate::config_manager::ConfigManager;

/// Checks the retained catalog route before model/list and background refreshes.
pub(crate) struct ModelCatalog {
    config_manager: ConfigManager,
    config: Arc<Config>,
    models_manager: SharedModelsManager,
}

impl ModelCatalog {
    pub(crate) fn new(
        config_manager: ConfigManager,
        config: Arc<Config>,
        models_manager: SharedModelsManager,
    ) -> Self {
        Self {
            config_manager,
            config,
            models_manager,
        }
    }

    pub(crate) async fn list_models(
        &self,
        refresh_strategy: RefreshStrategy,
    ) -> std::io::Result<Vec<ModelPreset>> {
        // Check before consulting even a warm cache, just as turn admission checks
        // the retained session route before using it.
        self.config_manager
            .check_thread_model_provider(&self.config)
            .await?;
        let mut presets = self
            .models_manager
            .list_models(refresh_strategy, self.config.http_client_factory())
            .await;
        append_gildata_presets(&mut presets);
        retain_gildata_only(&mut presets);
        Ok(presets)
    }
}

/// Append Gildata models to `model/list` so the picker can select them.
///
/// why: `model/list` only returns the startup provider's catalog (default
/// `openai`). Registering the `gildata` provider alone never surfaces its
/// models. Source catalog: `E:\openClaw\ai-data-agent\extensions\gildata\src\model-catalog.ts`
/// (12 static + `platform/v2/f1model/list` dynamic; here we ship the static set,
/// inference uses fallback metadata so no `/models` fetch is required).
/// Gate: only when `GILDATA_BASE_URL` is set (web-dev/prod bats always set it).
/// Template-clone keeps tool surface consistent with the bundled catalog;
/// `id` is namespaced (`gildata/<slug>`) for UI provider routing,
/// `model` stays bare (`<slug>`) for upstream inference.

/// Keep only Gildata presets so initial install shows no GPT models,
/// and mark DeepSeek-V4.1-Flash as the default picker model.
fn retain_gildata_only(presets: &mut Vec<ModelPreset>) {
    presets.retain(|p| p.id.starts_with("gildata/"));
    const DEFAULT_SLUG: &str = "DeepSeek-V4.1-Flash";
    let mut found = false;
    for p in presets.iter_mut() {
        p.show_in_picker = true;
        p.supported_in_api = true;
        let is_def = p.model == DEFAULT_SLUG;
        p.is_default = is_def;
        if is_def {
            found = true;
        }
    }
    if !found {
        if let Some(first) = presets.first_mut() {
            first.is_default = true;
        }
    }
}

/// Append Gildata models to `model/list` so the picker can select them.
/// Template-clone keeps tool surface consistent with the bundled catalog.
fn append_gildata_presets(presets: &mut Vec<ModelPreset>) {
    // Shim is local; presets always show (requests go through the shim,
    // which reads GILDATA_BASE_URL itself). No env gate here.
    let Some(template) = presets.first().cloned() else {
        return;
    };
    const GILDATA_MODELS: &[(&str, &str, &str)] = &[
        (
            "qwen3.8-flash",
            "Qwen3.8-Flash",
            "Gildata default chat model",
        ),
        ("qwen3.8-max", "Qwen3.8-Max", "Gildata high-capability Qwen"),
        (
            "DeepSeek-V4-Pro",
            "DeepSeek-V4-Pro",
            "Gildata DeepSeek pro reasoning",
        ),
        (
            "DeepSeek-V4.1-Flash",
            "DeepSeek-V4.1-Flash",
            "Gildata DeepSeek V4.1 flash",
        ),
    ];
    for (slug, display, desc) in GILDATA_MODELS {
        let id = format!("gildata/{slug}");
        if presets.iter().any(|p| p.id == id) {
            continue;
        }
        presets.push(ModelPreset {
            id,
            model: slug.to_string(),
            display_name: display.to_string(),
            description: desc.to_string(),
            is_default: false,
            show_in_picker: true,
            supported_in_api: true,
            ..template.clone()
        });
    }
}
