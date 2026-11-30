CREATE TABLE "user_t3code_integration" (
	"user_id" text PRIMARY KEY,
	"mcp_url" text NOT NULL,
	"issuer" text NOT NULL,
	"revocation_endpoint" text,
	"client_id" text NOT NULL,
	"encrypted_access_token" text NOT NULL,
	"access_token_nonce" text NOT NULL,
	"access_token_tag" text NOT NULL,
	"scopes" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"environment_id" text NOT NULL,
	"environment_label" text,
	"status" text DEFAULT 'active' NOT NULL,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_verified_at" timestamp with time zone,
	"last_check_status" text,
	"last_check_error" text
);
--> statement-breakpoint
CREATE TABLE "user_t3code_oauth_state" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"user_id" text NOT NULL,
	"state_hash" text NOT NULL UNIQUE,
	"code_verifier" text NOT NULL,
	"mcp_url" text NOT NULL,
	"resource" text NOT NULL,
	"authorization_server_url" text NOT NULL,
	"authorization_server_metadata" jsonb NOT NULL,
	"client_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "user_t3code_oauth_state_user_idx" ON "user_t3code_oauth_state" ("user_id");--> statement-breakpoint
ALTER TABLE "user_t3code_integration" ADD CONSTRAINT "user_t3code_integration_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "user_t3code_oauth_state" ADD CONSTRAINT "user_t3code_oauth_state_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;