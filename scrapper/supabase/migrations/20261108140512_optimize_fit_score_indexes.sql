create index if not exists trend_engine_fit_scores_video_id_idx
    on public.trend_engine_fit_scores (video_id);

create index if not exists trend_engine_fit_score_categories_category_id_idx
    on public.trend_engine_fit_score_categories (category_id);

alter table public.match_result
    drop constraint if exists match_result_evaluation_id_element_id_key;
