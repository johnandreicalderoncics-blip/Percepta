import pytest

from percepta.config import Settings, SettingsError


def test_defaults_and_actor_input_from_environment():
    settings = Settings.from_env(
        {
            "APIFY_TIKTOK_INPUT_JSON": '{"resultsLimit": 100}',
            "MIN_TREND_OCCURRENCES": "1",
        }
    )

    assert settings.daily_sample_size == 100
    assert settings.lookback_days == 7
    assert settings.min_trend_occurrences == 1
    assert settings.apify_tiktok_input == {"resultsLimit": 100}
    assert settings.apify_tiktok_actor_id == "kaitoeasyapi/tiktok-search-scraper"
    assert settings.apify_instagram_actor_id == "apify/instagram-scraper"
    assert settings.apify_instagram_urls == ()
    assert settings.apify_instagram_results_limit == 40
    assert settings.include_non_growing_trends is True


def test_invalid_actor_input_is_reported():
    with pytest.raises(SettingsError, match="APIFY_TIKTOK_INPUT_JSON"):
        Settings.from_env({"APIFY_TIKTOK_INPUT_JSON": "[]"})


def test_required_integration_settings_fail_explicitly():
    with pytest.raises(SettingsError, match="APIFY_API_TOKEN"):
        Settings.from_env({}).require_apify("tiktok")

    settings = Settings.from_env({"APIFY_API_TOKEN": "token"})
    with pytest.raises(SettingsError, match="actor ID"):
        from dataclasses import replace

        replace(settings, apify_tiktok_actor_id=None).require_apify("tiktok")

    with pytest.raises(SettingsError, match="discovery seeds"):
        settings.require_apify("tiktok")

    with pytest.raises(SettingsError, match="SUPABASE_URL"):
        settings.require_supabase()


def test_invalid_numeric_setting_is_reported():
    with pytest.raises(SettingsError, match="DAILY_SAMPLE_SIZE"):
        Settings.from_env({"DAILY_SAMPLE_SIZE": "0"})


def test_sample_size_can_be_configured_up_to_database_limit():
    assert Settings.from_env({"DAILY_SAMPLE_SIZE": "10"}).daily_sample_size == 10
    with pytest.raises(SettingsError, match="cannot exceed 100"):
        Settings.from_env({"DAILY_SAMPLE_SIZE": "101"})


def test_lookback_and_ranking_limits_cannot_be_weakened():
    with pytest.raises(SettingsError, match="must be 7"):
        Settings.from_env({"LOOKBACK_DAYS": "14"})
    with pytest.raises(SettingsError, match="cannot exceed 10"):
        Settings.from_env({"TRENDS_PER_CATEGORY": "11"})


def test_scoring_api_key_must_have_sufficient_length():
    with pytest.raises(SettingsError, match="at least 32"):
        Settings.from_env({"PERCEPTA_API_KEY": "too-short"})


def test_apify_wait_timeout_defaults_and_override():
    from percepta.apify import ApifyClient

    assert Settings.from_env({}).apify_wait_timeout_seconds == 1500
    settings = Settings.from_env({"APIFY_WAIT_TIMEOUT_SECONDS": "900"})
    assert settings.apify_wait_timeout_seconds == 900
    assert ApifyClient(settings).wait_timeout == 900


@pytest.mark.parametrize("raw", ["false", "FALSE", "0", "off", "no"])
def test_non_growing_trends_can_be_switched_off(raw):
    assert Settings.from_env({"INCLUDE_NON_GROWING_TRENDS": raw}).include_non_growing_trends is False


@pytest.mark.parametrize("raw", ["true", "TRUE", "1", "on", "yes"])
def test_non_growing_trends_can_be_switched_on(raw):
    assert Settings.from_env({"INCLUDE_NON_GROWING_TRENDS": raw}).include_non_growing_trends is True


def test_blank_non_growing_trends_falls_back_to_the_default():
    assert Settings.from_env({"INCLUDE_NON_GROWING_TRENDS": ""}).include_non_growing_trends is True


def test_invalid_non_growing_trends_flag_is_reported():
    with pytest.raises(SettingsError, match="INCLUDE_NON_GROWING_TRENDS"):
        Settings.from_env({"INCLUDE_NON_GROWING_TRENDS": "maybe"})
