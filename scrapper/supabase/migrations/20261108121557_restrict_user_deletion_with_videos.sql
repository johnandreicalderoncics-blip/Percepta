alter table public.video
    drop constraint video_user_id_fkey;

alter table public.video
    add constraint video_user_id_fkey
    foreign key (user_id)
    references public.user_account(user_id)
    on delete restrict;
