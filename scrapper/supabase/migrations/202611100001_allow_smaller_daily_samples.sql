do $migration$
declare
    v_definition text;
    v_old_condition constant text := 'if p_sample_size is distinct from 100 then';
    v_old_message constant text := 'daily sample size must be exactly 100';
begin
    select pg_get_functiondef(
        'public.publish_daily_snapshot(uuid,integer,jsonb,jsonb)'::regprocedure
    )
    into strict v_definition;

    if position(v_old_condition in v_definition) = 0
       or position(v_old_message in v_definition) = 0 then
        raise exception
            'publish_daily_snapshot does not have the expected 100-post validation';
    end if;

    v_definition := replace(
        v_definition,
        v_old_condition,
        'if p_sample_size is null or p_sample_size < 1 or p_sample_size > 100 then'
    );
    v_definition := replace(
        v_definition,
        v_old_message,
        'daily sample size must be between 1 and 100'
    );
    execute v_definition;
end;
$migration$;
