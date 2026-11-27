CREATE TABLE "coding_submissions" (
	"id" text PRIMARY KEY NOT NULL,
	"contest_id" text NOT NULL,
	"round_id" text NOT NULL,
	"question_id" text NOT NULL,
	"user_id" text NOT NULL,
	"language" text NOT NULL,
	"source_code" text NOT NULL,
	"full_source_code" text NOT NULL,
	"status" text NOT NULL,
	"score" integer NOT NULL,
	"max_score" integer NOT NULL,
	"passed_count" integer NOT NULL,
	"total_count" integer NOT NULL,
	"execution_time_ms" double precision NOT NULL,
	"time_taken_seconds" integer DEFAULT 0 NOT NULL,
	"run_id" text NOT NULL,
	"compile_error" text,
	"test_case_results" jsonb NOT NULL,
	"submitted_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "contest_enrollments" (
	"contest_id" text NOT NULL,
	"user_id" text NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contest_enrollments_contest_id_user_id_pk" PRIMARY KEY("contest_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "contests" (
	"id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"slug" text NOT NULL,
	"join_code" text NOT NULL,
	"strict_mode" boolean DEFAULT false NOT NULL,
	"description" text NOT NULL,
	"organizer_id" text NOT NULL,
	"organizer_name" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"rounds" jsonb NOT NULL,
	CONSTRAINT "contests_join_code_key" UNIQUE("join_code")
);
--> statement-breakpoint
CREATE TABLE "mcq_submissions" (
	"id" text PRIMARY KEY NOT NULL,
	"contest_id" text NOT NULL,
	"round_id" text NOT NULL,
	"question_id" text NOT NULL,
	"user_id" text NOT NULL,
	"selected_option_id" text NOT NULL,
	"is_correct" boolean NOT NULL,
	"score" integer NOT NULL,
	"time_taken_seconds" integer DEFAULT 0 NOT NULL,
	"submitted_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "proctoring_violations" (
	"contest_id" text NOT NULL,
	"user_id" text NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"last_reason" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proctoring_violations_contest_id_user_id_pk" PRIMARY KEY("contest_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "question_attempts" (
	"contest_id" text NOT NULL,
	"round_id" text NOT NULL,
	"question_id" text NOT NULL,
	"user_id" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "question_attempts_contest_id_round_id_question_id_user_id_pk" PRIMARY KEY("contest_id","round_id","question_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "questions" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "score_overrides" (
	"contest_id" text NOT NULL,
	"round_id" text NOT NULL,
	"user_id" text NOT NULL,
	"override_score" integer NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"updated_by" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "score_overrides_contest_id_round_id_user_id_pk" PRIMARY KEY("contest_id","round_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"token" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"handle" text NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_key" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "contest_enrollments" ADD CONSTRAINT "contest_enrollments_contest_id_contests_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."contests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contest_enrollments" ADD CONSTRAINT "contest_enrollments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proctoring_violations" ADD CONSTRAINT "proctoring_violations_contest_id_contests_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."contests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proctoring_violations" ADD CONSTRAINT "proctoring_violations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_attempts" ADD CONSTRAINT "question_attempts_contest_id_contests_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."contests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_attempts" ADD CONSTRAINT "question_attempts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "score_overrides" ADD CONSTRAINT "score_overrides_contest_id_contests_id_fk" FOREIGN KEY ("contest_id") REFERENCES "public"."contests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "score_overrides" ADD CONSTRAINT "score_overrides_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;