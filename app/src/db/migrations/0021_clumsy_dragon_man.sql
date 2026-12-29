CREATE TYPE "public"."app_scope" AS ENUM('projects_portal', 'lekha');--> statement-breakpoint
CREATE TABLE "user_app_scope_join" (
	"user_id" text NOT NULL,
	"scope" "app_scope" NOT NULL,
	CONSTRAINT "user_app_scope_join_user_id_scope_pk" PRIMARY KEY("user_id","scope")
);
