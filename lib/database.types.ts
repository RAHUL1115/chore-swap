
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "activity": {
                  Row: {
                    "actor_account_id": string | null,"actor_member_id": string | null,"changes": Json | null,"chore_id": string | null,"created_at": string,"household_id": string,"id": number,"kind": string,"request_id": string | null,"snapshot": Json | null,"summary": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_account_id"?: string | null,"actor_member_id"?: string | null,"changes"?: Json | null,"chore_id"?: string | null,"created_at"?: string,"household_id": string,"id"?: never,"kind": string,"request_id"?: string | null,"snapshot"?: Json | null,"summary": string
                  }
                  Update: {
                    "actor_account_id"?: string | null,"actor_member_id"?: string | null,"changes"?: Json | null,"chore_id"?: string | null,"created_at"?: string,"household_id"?: string,"id"?: never,"kind"?: string,"request_id"?: string | null,"snapshot"?: Json | null,"summary"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "activity_actor_in_household"
      columns: ["household_id","actor_member_id"]
isOneToOne: false
      referencedRelation: "members"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "activity_chore_in_household"
      columns: ["household_id","chore_id"]
isOneToOne: false
      referencedRelation: "chores"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "activity_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "activity_kind_fk"
      columns: ["kind"]
isOneToOne: false
      referencedRelation: "activity_kinds"
      referencedColumns: ["kind"]
    },{
      foreignKeyName: "activity_request_in_household"
      columns: ["household_id","request_id"]
isOneToOne: false
      referencedRelation: "swap_requests"
      referencedColumns: ["household_id","id"]
    }
                  ]
                },"activity_kinds": {
                  Row: {
                    "kind": string
                  }
                  ComputedFields: never
                  Insert: {
                    "kind": string
                  }
                  Update: {
                    "kind"?: string
                  }
                  Relationships: [
                    
                  ]
                },"chores": {
                  Row: {
                    "assignee_id": string | null,"created_at": string,"deleted_at": string | null,"done": boolean,"due_date": string,"effort": number,"household_id": string,"id": string,"name": string,"notes": string | null,"occurrence_on": string | null,"room": string | null,"schedule_id": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "assignee_id"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"done"?: boolean,"due_date": string,"effort": number,"household_id": string,"id"?: string,"name": string,"notes"?: string | null,"occurrence_on"?: string | null,"room"?: string | null,"schedule_id"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "assignee_id"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"done"?: boolean,"due_date"?: string,"effort"?: number,"household_id"?: string,"id"?: string,"name"?: string,"notes"?: string | null,"occurrence_on"?: string | null,"room"?: string | null,"schedule_id"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "chores_assignee_in_household"
      columns: ["household_id","assignee_id"]
isOneToOne: false
      referencedRelation: "members"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "chores_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    }
                  ]
                },"currencies": {
                  Row: {
                    "code": string,"minor_digits": number,"symbol": string
                  }
                  ComputedFields: never
                  Insert: {
                    "code": string,"minor_digits": number,"symbol": string
                  }
                  Update: {
                    "code"?: string,"minor_digits"?: number,"symbol"?: string
                  }
                  Relationships: [
                    
                  ]
                },"disputes": {
                  Row: {
                    "created_at": string,"expense_id": string,"expense_version": number,"household_id": string,"id": string,"member_id": string,"reason": string,"resolved_at": string | null,"responded_at": string | null,"response": string | null,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"expense_id": string,"expense_version": number,"household_id": string,"id"?: string,"member_id": string,"reason": string,"resolved_at"?: string | null,"responded_at"?: string | null,"response"?: string | null,"status"?: string
                  }
                  Update: {
                    "created_at"?: string,"expense_id"?: string,"expense_version"?: number,"household_id"?: string,"id"?: string,"member_id"?: string,"reason"?: string,"resolved_at"?: string | null,"responded_at"?: string | null,"response"?: string | null,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "disputes_expense_fk"
      columns: ["household_id","expense_id"]
isOneToOne: false
      referencedRelation: "expenses"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "disputes_member_fk"
      columns: ["household_id","member_id"]
isOneToOne: false
      referencedRelation: "members"
      referencedColumns: ["household_id","id"]
    }
                  ]
                },"expense_consents": {
                  Row: {
                    "amount_minor": number,"decided_at": string | null,"decision": string | null,"household_id": string,"member_id": string,"proposal_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_minor": number,"decided_at"?: string | null,"decision"?: string | null,"household_id": string,"member_id": string,"proposal_id": string
                  }
                  Update: {
                    "amount_minor"?: number,"decided_at"?: string | null,"decision"?: string | null,"household_id"?: string,"member_id"?: string,"proposal_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "expense_consents_member_fk"
      columns: ["household_id","member_id"]
isOneToOne: false
      referencedRelation: "members"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "expense_consents_proposal_fk"
      columns: ["household_id","proposal_id"]
isOneToOne: false
      referencedRelation: "expense_proposals"
      referencedColumns: ["household_id","id"]
    }
                  ]
                },"expense_proposals": {
                  Row: {
                    "base_version": number | null,"created_at": string,"currency": string,"expense_id": string | null,"household_id": string,"id": string,"payer_id": string,"proposal": NonNullable<Json>,"reason": string | null,"resolved_at": string | null,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "base_version"?: number | null,"created_at"?: string,"currency": string,"expense_id"?: string | null,"household_id": string,"id"?: string,"payer_id": string,"proposal": NonNullable<Json>,"reason"?: string | null,"resolved_at"?: string | null,"status"?: string
                  }
                  Update: {
                    "base_version"?: number | null,"created_at"?: string,"currency"?: string,"expense_id"?: string | null,"household_id"?: string,"id"?: string,"payer_id"?: string,"proposal"?: NonNullable<Json>,"reason"?: string | null,"resolved_at"?: string | null,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "expense_proposals_currency_fkey"
      columns: ["currency"]
isOneToOne: false
      referencedRelation: "currencies"
      referencedColumns: ["code"]
    },{
      foreignKeyName: "expense_proposals_expense_fk"
      columns: ["household_id","expense_id"]
isOneToOne: false
      referencedRelation: "expenses"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "expense_proposals_expense_fk"
      columns: ["household_id","expense_id"]
isOneToOne: false
      referencedRelation: "ledger_entries"
      referencedColumns: ["household_id","source_id"]
    },{
      foreignKeyName: "expense_proposals_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "expense_proposals_payer_fk"
      columns: ["household_id","payer_id"]
isOneToOne: false
      referencedRelation: "members"
      referencedColumns: ["household_id","id"]
    }
                  ]
                },"expense_revisions": {
                  Row: {
                    "actor_member_id": string,"created_at": string,"expense_id": string,"household_id": string,"id": number,"kind": string,"reason": string | null,"snapshot": NonNullable<Json>,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_member_id": string,"created_at"?: string,"expense_id": string,"household_id": string,"id"?: never,"kind": string,"reason"?: string | null,"snapshot": NonNullable<Json>,"version": number
                  }
                  Update: {
                    "actor_member_id"?: string,"created_at"?: string,"expense_id"?: string,"household_id"?: string,"id"?: never,"kind"?: string,"reason"?: string | null,"snapshot"?: NonNullable<Json>,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "expense_revisions_actor_fk"
      columns: ["household_id","actor_member_id"]
isOneToOne: false
      referencedRelation: "members"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "expense_revisions_expense_fk"
      columns: ["household_id","expense_id"]
isOneToOne: false
      referencedRelation: "expenses"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "expense_revisions_expense_fk"
      columns: ["household_id","expense_id"]
isOneToOne: false
      referencedRelation: "ledger_entries"
      referencedColumns: ["household_id","source_id"]
    }
                  ]
                },"expense_shares": {
                  Row: {
                    "amount_minor": number,"expense_id": string,"household_id": string,"member_id": string,"position": number
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_minor": number,"expense_id": string,"household_id": string,"member_id": string,"position": number
                  }
                  Update: {
                    "amount_minor"?: number,"expense_id"?: string,"household_id"?: string,"member_id"?: string,"position"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "expense_shares_expense_fk"
      columns: ["household_id","expense_id"]
isOneToOne: false
      referencedRelation: "expenses"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "expense_shares_expense_fk"
      columns: ["household_id","expense_id"]
isOneToOne: false
      referencedRelation: "ledger_entries"
      referencedColumns: ["household_id","source_id"]
    },{
      foreignKeyName: "expense_shares_member_fk"
      columns: ["household_id","member_id"]
isOneToOne: false
      referencedRelation: "members"
      referencedColumns: ["household_id","id"]
    }
                  ]
                },"expenses": {
                  Row: {
                    "category": string,"created_at": string,"currency": string,"description": string,"household_id": string,"id": string,"payer_id": string,"pro_order_id": string | null,"reversal_reason": string | null,"reversed_at": string | null,"spent_on": string,"split": string,"total_minor": number,"updated_at": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "category": string,"created_at"?: string,"currency": string,"description": string,"household_id": string,"id"?: string,"payer_id": string,"pro_order_id"?: string | null,"reversal_reason"?: string | null,"reversed_at"?: string | null,"spent_on": string,"split": string,"total_minor": number,"updated_at"?: string,"version"?: number
                  }
                  Update: {
                    "category"?: string,"created_at"?: string,"currency"?: string,"description"?: string,"household_id"?: string,"id"?: string,"payer_id"?: string,"pro_order_id"?: string | null,"reversal_reason"?: string | null,"reversed_at"?: string | null,"spent_on"?: string,"split"?: string,"total_minor"?: number,"updated_at"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "expenses_currency_fkey"
      columns: ["currency"]
isOneToOne: false
      referencedRelation: "currencies"
      referencedColumns: ["code"]
    },{
      foreignKeyName: "expenses_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "expenses_payer_fk"
      columns: ["household_id","payer_id"]
isOneToOne: false
      referencedRelation: "members"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "expenses_pro_order_fk"
      columns: ["household_id","pro_order_id"]
isOneToOne: false
      referencedRelation: "pro_orders"
      referencedColumns: ["household_id","id"]
    }
                  ]
                },"household_goals": {
                  Row: {
                    "active": boolean,"celebrated_at": string | null,"household_id": string,"id": string,"reward": string | null,"set_by": string,"target_percent": number,"updated_at": string,"week_start": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active"?: boolean,"celebrated_at"?: string | null,"household_id": string,"id"?: string,"reward"?: string | null,"set_by": string,"target_percent"?: number,"updated_at"?: string,"week_start": string
                  }
                  Update: {
                    "active"?: boolean,"celebrated_at"?: string | null,"household_id"?: string,"id"?: string,"reward"?: string | null,"set_by"?: string,"target_percent"?: number,"updated_at"?: string,"week_start"?: string
                  }
                  Relationships: []
                },"goal_celebrations_seen": {
                  Row: {
                    "goal_id": string,"household_id": string,"member_id": string,"seen_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "goal_id": string,"household_id": string,"member_id": string,"seen_at"?: string
                  }
                  Update: {
                    "goal_id"?: string,"household_id"?: string,"member_id"?: string,"seen_at"?: string
                  }
                  Relationships: []
                },"celebration_preferences": {
                  Row: {
                    "household_id": string,"member_id": string,"reduce_motion": boolean,"show_celebrations": boolean,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "household_id": string,"member_id": string,"reduce_motion"?: boolean,"show_celebrations"?: boolean,"updated_at"?: string
                  }
                  Update: {
                    "household_id"?: string,"member_id"?: string,"reduce_motion"?: boolean,"show_celebrations"?: boolean,"updated_at"?: string
                  }
                  Relationships: []
                },"badges": {
                  Row: {
                    "awarded_at": string,"chore_id": string,"household_id": string,"id": string,"kind": string,"member_id": string,"request_id": string | null,"revoked_at": string | null,"seen_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "awarded_at"?: string,"chore_id": string,"household_id": string,"id"?: string,"kind": string,"member_id": string,"request_id"?: string | null,"revoked_at"?: string | null,"seen_at"?: string | null
                  }
                  Update: {
                    "awarded_at"?: string,"chore_id"?: string,"household_id"?: string,"id"?: string,"kind"?: string,"member_id"?: string,"request_id"?: string | null,"revoked_at"?: string | null,"seen_at"?: string | null
                  }
                  Relationships: [
                    {
                      foreignKeyName: "badges_chore_fk"
                      columns: ["household_id", "chore_id"]
                      isOneToOne: false
                      referencedRelation: "chores"
                      referencedColumns: ["household_id", "id"]
                    },
                  ]
                },"household_entitlements": {
                  Row: {
                    "granted_at": string,"household_id": string,"product": string,"purchase_id": string | null,"source": string
                  }
                  ComputedFields: never
                  Insert: {
                    "granted_at"?: string,"household_id": string,"product"?: string,"purchase_id"?: string | null,"source": string
                  }
                  Update: {
                    "granted_at"?: string,"household_id"?: string,"product"?: string,"purchase_id"?: string | null,"source"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "household_entitlements_household_id_fkey"
      columns: ["household_id"]
isOneToOne: true
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "household_entitlements_purchase_fk"
      columns: ["household_id","purchase_id"]
isOneToOne: false
      referencedRelation: "pro_orders"
      referencedColumns: ["household_id","id"]
    }
                  ]
                },"pro_payment_attempts": {
                  Row: {
                    "attempt_no": number,"check_count": number,"checkout_url": string | null,"completed_at": string | null,"created_at": string,"failure_reason": string | null,"household_id": string,"id": string,"idempotency_key": string,"init_sent_at": string | null,"last_check_result": string | null,"last_checked_at": string | null,"next_check_at": string | null,"order_id": string,"paid_observed_at": string | null,"provider": string,"provider_order_id": string | null,"provider_payment_id": string | null,"provider_status": string | null,"status": string,"updated_at": string,"verified_amount_minor": number | null,"verified_currency": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "attempt_no": number,"check_count"?: number,"checkout_url"?: string | null,"completed_at"?: string | null,"created_at"?: string,"failure_reason"?: string | null,"household_id": string,"id"?: string,"idempotency_key"?: string,"init_sent_at"?: string | null,"last_check_result"?: string | null,"last_checked_at"?: string | null,"next_check_at"?: string | null,"order_id": string,"paid_observed_at"?: string | null,"provider"?: string,"provider_order_id"?: string | null,"provider_payment_id"?: string | null,"provider_status"?: string | null,"status"?: string,"updated_at"?: string,"verified_amount_minor"?: number | null,"verified_currency"?: string | null
                  }
                  Update: {
                    "attempt_no"?: number,"check_count"?: number,"checkout_url"?: string | null,"completed_at"?: string | null,"created_at"?: string,"failure_reason"?: string | null,"household_id"?: string,"id"?: string,"idempotency_key"?: string,"init_sent_at"?: string | null,"last_check_result"?: string | null,"last_checked_at"?: string | null,"next_check_at"?: string | null,"order_id"?: string,"paid_observed_at"?: string | null,"provider"?: string,"provider_order_id"?: string | null,"provider_payment_id"?: string | null,"provider_status"?: string | null,"status"?: string,"updated_at"?: string,"verified_amount_minor"?: number | null,"verified_currency"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "pro_payment_attempts_order_fk"
      columns: ["household_id","order_id"]
isOneToOne: false
      referencedRelation: "pro_orders"
      referencedColumns: ["household_id","id"]
    }
                  ]
                },"pro_orders": {
                  Row: {
                    "agreed_at": string,"amount_minor": number,"cancel_reason": string | null,"cancelled_by": string | null,"checkout_started_at": string | null,"created_at": string,"currency": string,"expires_at": string,"failure_reason": string | null,"finalized_at": string | null,"household_id": string,"id": string,"product": string,"purchaser_id": string,"reference": string,"resolved_at": string | null,"review_reason": string | null,"roster_version": string,"split": string,"status": string,"updated_at": string,"verified_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "agreed_at": string,"amount_minor": number,"cancel_reason"?: string | null,"cancelled_by"?: string | null,"checkout_started_at"?: string | null,"created_at"?: string,"currency": string,"expires_at": string,"failure_reason"?: string | null,"finalized_at"?: string | null,"household_id": string,"id"?: string,"product"?: string,"purchaser_id": string,"reference"?: string,"resolved_at"?: string | null,"review_reason"?: string | null,"roster_version": string,"split": string,"status"?: string,"updated_at"?: string,"verified_at"?: string | null
                  }
                  Update: {
                    "agreed_at"?: string,"amount_minor"?: number,"cancel_reason"?: string | null,"cancelled_by"?: string | null,"checkout_started_at"?: string | null,"created_at"?: string,"currency"?: string,"expires_at"?: string,"failure_reason"?: string | null,"finalized_at"?: string | null,"household_id"?: string,"id"?: string,"product"?: string,"purchaser_id"?: string,"reference"?: string,"resolved_at"?: string | null,"review_reason"?: string | null,"roster_version"?: string,"split"?: string,"status"?: string,"updated_at"?: string,"verified_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "pro_orders_cancelled_by_fk"
      columns: ["household_id","cancelled_by"]
isOneToOne: false
      referencedRelation: "members"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "pro_orders_currency_fkey"
      columns: ["currency"]
isOneToOne: false
      referencedRelation: "currencies"
      referencedColumns: ["code"]
    },{
      foreignKeyName: "pro_orders_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pro_orders_purchaser_fk"
      columns: ["household_id","purchaser_id"]
isOneToOne: false
      referencedRelation: "members"
      referencedColumns: ["household_id","id"]
    }
                  ]
                },"pro_payment_issues": {
                  Row: {
                    "attempt_id": string | null,"detected_at": string,"household_id": string,"id": string,"kind": string,"order_id": string,"provider_payment_id": string | null,"resolution": string | null,"resolution_note": string | null,"resolved_at": string | null,"resolved_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "attempt_id"?: string | null,"detected_at"?: string,"household_id": string,"id"?: string,"kind": string,"order_id": string,"provider_payment_id"?: string | null,"resolution"?: string | null,"resolution_note"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null
                  }
                  Update: {
                    "attempt_id"?: string | null,"detected_at"?: string,"household_id"?: string,"id"?: string,"kind"?: string,"order_id"?: string,"provider_payment_id"?: string | null,"resolution"?: string | null,"resolution_note"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "pro_payment_issues_attempt_id_fkey"
      columns: ["attempt_id"]
isOneToOne: false
      referencedRelation: "pro_payment_attempts"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "pro_payment_issues_order_fk"
      columns: ["household_id","order_id"]
isOneToOne: false
      referencedRelation: "pro_orders"
      referencedColumns: ["household_id","id"]
    }
                  ]
                },"pro_webhook_events": {
                  Row: {
                    "dedupe_key": string,"deliveries": number,"delivery_id": string | null,"event_id": string | null,"id": string,"outcome": string | null,"payment_id_hint": string | null,"process_attempts": number,"processed_at": string | null,"provider": string,"received_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "dedupe_key": string,"deliveries"?: number,"delivery_id"?: string | null,"event_id"?: string | null,"id"?: string,"outcome"?: string | null,"payment_id_hint"?: string | null,"process_attempts"?: number,"processed_at"?: string | null,"provider"?: string,"received_at"?: string
                  }
                  Update: {
                    "dedupe_key"?: string,"deliveries"?: number,"delivery_id"?: string | null,"event_id"?: string | null,"id"?: string,"outcome"?: string | null,"payment_id_hint"?: string | null,"process_attempts"?: number,"processed_at"?: string | null,"provider"?: string,"received_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"pro_order_shares": {
                  Row: {
                    "amount_minor": number,"household_id": string,"member_id": string,"order_id": string,"position": number
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_minor": number,"household_id": string,"member_id": string,"order_id": string,"position": number
                  }
                  Update: {
                    "amount_minor"?: number,"household_id"?: string,"member_id"?: string,"order_id"?: string,"position"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "pro_order_shares_member_fk"
      columns: ["household_id","member_id"]
isOneToOne: false
      referencedRelation: "members"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "pro_order_shares_order_fk"
      columns: ["household_id","order_id"]
isOneToOne: false
      referencedRelation: "pro_orders"
      referencedColumns: ["household_id","id"]
    }
                  ]
                },"households": {
                  Row: {
                    "archived_at": string | null,"created_at": string,"currency": string,"id": string,"is_demo": boolean,"name": string,"owner": string | null,"restorer_id": string | null,"time_zone": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"created_at"?: string,"currency"?: string,"id"?: string,"is_demo"?: boolean,"name": string,"owner"?: string | null,"restorer_id"?: string | null,"time_zone"?: string | null
                  }
                  Update: {
                    "archived_at"?: string | null,"created_at"?: string,"currency"?: string,"id"?: string,"is_demo"?: boolean,"name"?: string,"owner"?: string | null,"restorer_id"?: string | null,"time_zone"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"invites": {
                  Row: {
                    "cancelled_at": string | null,"created_at": string,"created_by": string,"email": string,"expires_at": string,"household_id": string,"id": string,"token_hash": string,"used_at": string | null,"used_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "cancelled_at"?: string | null,"created_at"?: string,"created_by": string,"email": string,"expires_at"?: string,"household_id": string,"id"?: string,"token_hash": string,"used_at"?: string | null,"used_by"?: string | null
                  }
                  Update: {
                    "cancelled_at"?: string | null,"created_at"?: string,"created_by"?: string,"email"?: string,"expires_at"?: string,"household_id"?: string,"id"?: string,"token_hash"?: string,"used_at"?: string | null,"used_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "invites_creator_in_household"
      columns: ["household_id","created_by"]
isOneToOne: false
      referencedRelation: "members"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "invites_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    }
                  ]
                },"members": {
                  Row: {
                    "account_id": string | null,"colour": string,"created_at": string,"demo_slot": string | null,"display_name": string,"household_id": string,"id": string,"is_admin": boolean,"left_at": string | null,"left_reason": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "account_id"?: string | null,"colour": string,"created_at"?: string,"demo_slot"?: string | null,"display_name": string,"household_id": string,"id"?: string,"is_admin"?: boolean,"left_at"?: string | null,"left_reason"?: string | null
                  }
                  Update: {
                    "account_id"?: string | null,"colour"?: string,"created_at"?: string,"demo_slot"?: string | null,"display_name"?: string,"household_id"?: string,"id"?: string,"is_admin"?: boolean,"left_at"?: string | null,"left_reason"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "members_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    }
                  ]
                },"notifications": {
                  Row: {
                    "account_id": string,"activity_id": number | null,"created_at": string,"data": Json | null,"household_id": string,"id": number,"kind": string,"read_at": string | null,"summary": string
                  }
                  ComputedFields: never
                  Insert: {
                    "account_id": string,"activity_id"?: number | null,"created_at"?: string,"data"?: Json | null,"household_id": string,"id"?: never,"kind": string,"read_at"?: string | null,"summary": string
                  }
                  Update: {
                    "account_id"?: string,"activity_id"?: number | null,"created_at"?: string,"data"?: Json | null,"household_id"?: string,"id"?: never,"kind"?: string,"read_at"?: string | null,"summary"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "notifications_activity_id_fkey"
      columns: ["activity_id"]
isOneToOne: false
      referencedRelation: "activity"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notifications_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notifications_kind_fkey"
      columns: ["kind"]
isOneToOne: false
      referencedRelation: "activity_kinds"
      referencedColumns: ["kind"]
    }
                  ]
                },"proposal_votes": {
                  Row: {
                    "household_id": string,"member_id": string,"proposal_id": string,"vote": boolean | null,"voted_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "household_id": string,"member_id": string,"proposal_id": string,"vote"?: boolean | null,"voted_at"?: string | null
                  }
                  Update: {
                    "household_id"?: string,"member_id"?: string,"proposal_id"?: string,"vote"?: boolean | null,"voted_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "proposal_votes_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "proposal_votes_member"
      columns: ["household_id","member_id"]
isOneToOne: false
      referencedRelation: "members"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "proposal_votes_proposal"
      columns: ["household_id","proposal_id"]
isOneToOne: false
      referencedRelation: "proposals"
      referencedColumns: ["household_id","id"]
    }
                  ]
                },"proposals": {
                  Row: {
                    "created_at": string,"expires_at": string,"household_id": string,"id": string,"kind": string,"needed": number,"proposed_by": string,"reason": string | null,"resolved_at": string | null,"status": string,"subject_id": string | null,"time_zone": string | null,"voters": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"expires_at"?: string,"household_id": string,"id"?: string,"kind": string,"needed": number,"proposed_by": string,"reason"?: string | null,"resolved_at"?: string | null,"status"?: string,"subject_id"?: string | null,"time_zone"?: string | null,"voters": number
                  }
                  Update: {
                    "created_at"?: string,"expires_at"?: string,"household_id"?: string,"id"?: string,"kind"?: string,"needed"?: number,"proposed_by"?: string,"reason"?: string | null,"resolved_at"?: string | null,"status"?: string,"subject_id"?: string | null,"time_zone"?: string | null,"voters"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "proposals_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "proposals_proposer_in_household"
      columns: ["household_id","proposed_by"]
isOneToOne: false
      referencedRelation: "members"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "proposals_subject_in_household"
      columns: ["household_id","subject_id"]
isOneToOne: false
      referencedRelation: "members"
      referencedColumns: ["household_id","id"]
    }
                  ]
                },"schedule_rotations": {
                  Row: {
                    "household_id": string,"member_id": string,"position": number,"schedule_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "household_id": string,"member_id": string,"position": number,"schedule_id": string
                  }
                  Update: {
                    "household_id"?: string,"member_id"?: string,"position"?: number,"schedule_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"schedule_skips": {
                  Row: {
                    "chore_id": string | null,"consumed_at": string | null,"created_at": string,"created_by": string,"household_id": string,"id": string,"occurrence_on": string,"schedule_id": string,"turn_member_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "chore_id"?: string | null,"consumed_at"?: string | null,"created_at"?: string,"created_by": string,"household_id": string,"id"?: string,"occurrence_on": string,"schedule_id": string,"turn_member_id"?: string | null
                  }
                  Update: {
                    "chore_id"?: string | null,"consumed_at"?: string | null,"created_at"?: string,"created_by"?: string,"household_id"?: string,"id"?: string,"occurrence_on"?: string,"schedule_id"?: string,"turn_member_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "schedule_skips_chore_fk"
      columns: ["household_id","chore_id"]
isOneToOne: false
      referencedRelation: "chores"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "schedule_skips_creator_fk"
      columns: ["household_id","created_by"]
isOneToOne: false
      referencedRelation: "members"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "schedule_skips_schedule_fk"
      columns: ["household_id","schedule_id"]
isOneToOne: false
      referencedRelation: "schedules"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "schedule_skips_turn_member_fk"
      columns: ["household_id","turn_member_id"]
isOneToOne: false
      referencedRelation: "members"
      referencedColumns: ["household_id","id"]
    }
                  ]
                },"schedules": {
                  Row: {
                    "created_at": string,"created_by": string,"effort": number,"generate_from": string,"household_id": string,"id": string,"interval_weeks": number,"is_general": boolean,"name": string,"next_position": number,"notes": string | null,"paused_at": string | null,"paused_by": string | null,"room": string | null,"starts_on": string,"stopped_at": string | null,"stopped_by": string | null,"weekdays": number[]
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by": string,"effort": number,"generate_from": string,"household_id": string,"id"?: string,"interval_weeks"?: number,"is_general": boolean,"name": string,"next_position"?: number,"notes"?: string | null,"paused_at"?: string | null,"paused_by"?: string | null,"room"?: string | null,"starts_on": string,"stopped_at"?: string | null,"stopped_by"?: string | null,"weekdays"?: number[]
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"effort"?: number,"generate_from"?: string,"household_id"?: string,"id"?: string,"interval_weeks"?: number,"is_general"?: boolean,"name"?: string,"next_position"?: number,"notes"?: string | null,"paused_at"?: string | null,"paused_by"?: string | null,"room"?: string | null,"starts_on"?: string,"stopped_at"?: string | null,"stopped_by"?: string | null,"weekdays"?: number[]
                  }
                  Relationships: [
                    
                  ]
                },"settlements": {
                  Row: {
                    "amount_minor": number,"created_at": string,"currency": string,"household_id": string,"id": string,"last_reminded_at": string | null,"note": string | null,"payer_id": string,"recipient_id": string,"reject_reason": string | null,"resolved_at": string | null,"simplified_id": string | null,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_minor": number,"created_at"?: string,"currency": string,"household_id": string,"id"?: string,"last_reminded_at"?: string | null,"note"?: string | null,"payer_id": string,"recipient_id": string,"reject_reason"?: string | null,"resolved_at"?: string | null,"simplified_id"?: string | null,"status"?: string
                  }
                  Update: {
                    "amount_minor"?: number,"created_at"?: string,"currency"?: string,"household_id"?: string,"id"?: string,"last_reminded_at"?: string | null,"note"?: string | null,"payer_id"?: string,"recipient_id"?: string,"reject_reason"?: string | null,"resolved_at"?: string | null,"simplified_id"?: string | null,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "settlements_currency_fkey"
      columns: ["currency"]
isOneToOne: false
      referencedRelation: "currencies"
      referencedColumns: ["code"]
    },{
      foreignKeyName: "settlements_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "settlements_payer_fk"
      columns: ["household_id","payer_id"]
isOneToOne: false
      referencedRelation: "members"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "settlements_recipient_fk"
      columns: ["household_id","recipient_id"]
isOneToOne: false
      referencedRelation: "members"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "settlements_simplified_fk"
      columns: ["household_id","simplified_id"]
isOneToOne: false
      referencedRelation: "simplified_repayments"
      referencedColumns: ["household_id","id"]
    }
                  ]
                },"simplified_repayments": {
                  Row: {
                    "amount_minor": number,"created_at": string,"currency": string,"household_id": string,"id": string,"payer_id": string,"recipient_id": string,"reject_reason": string | null,"resolved_at": string | null,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_minor": number,"created_at"?: string,"currency": string,"household_id": string,"id"?: string,"payer_id": string,"recipient_id": string,"reject_reason"?: string | null,"resolved_at"?: string | null,"status"?: string
                  }
                  Update: {
                    "amount_minor"?: number,"created_at"?: string,"currency"?: string,"household_id"?: string,"id"?: string,"payer_id"?: string,"recipient_id"?: string,"reject_reason"?: string | null,"resolved_at"?: string | null,"status"?: string
                  }
                  Relationships: [
                    
                  ]
                },"unavailability": {
                  Row: {
                    "created_at": string,"ends_on": string,"household_id": string,"id": string,"member_id": string,"starts_on": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"ends_on": string,"household_id": string,"id"?: string,"member_id": string,"starts_on": string
                  }
                  Update: {
                    "created_at"?: string,"ends_on"?: string,"household_id"?: string,"id"?: string,"member_id"?: string,"starts_on"?: string
                  }
                  Relationships: [
                    
                  ]
                },"swap_requests": {
                  Row: {
                    "cancel_reason": string | null,"changed_fields": Json | null,"created_at": string,"household_id": string,"id": string,"kind": string,"note": string | null,"offered_chore_id": string,"offered_snapshot": NonNullable<Json>,"recipient_id": string,"requested_chore_id": string | null,"requested_snapshot": Json | null,"resolved_at": string | null,"resolved_by": string | null,"sender_id": string,"status": string,"totals": Json | null
                  }
                  ComputedFields: never
                  Insert: {
                    "cancel_reason"?: string | null,"changed_fields"?: Json | null,"created_at"?: string,"household_id": string,"id"?: string,"kind"?: string,"note"?: string | null,"offered_chore_id": string,"offered_snapshot": NonNullable<Json>,"recipient_id": string,"requested_chore_id"?: string | null,"requested_snapshot"?: Json | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"sender_id": string,"status"?: string,"totals"?: Json | null
                  }
                  Update: {
                    "cancel_reason"?: string | null,"changed_fields"?: Json | null,"created_at"?: string,"household_id"?: string,"id"?: string,"kind"?: string,"note"?: string | null,"offered_chore_id"?: string,"offered_snapshot"?: NonNullable<Json>,"recipient_id"?: string,"requested_chore_id"?: string | null,"requested_snapshot"?: Json | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"sender_id"?: string,"status"?: string,"totals"?: Json | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "swap_requests_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "swap_requests_offered_in_household"
      columns: ["household_id","offered_chore_id"]
isOneToOne: false
      referencedRelation: "chores"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "swap_requests_recipient_in_household"
      columns: ["household_id","recipient_id"]
isOneToOne: false
      referencedRelation: "members"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "swap_requests_requested_in_household"
      columns: ["household_id","requested_chore_id"]
isOneToOne: false
      referencedRelation: "chores"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "swap_requests_resolver_in_household"
      columns: ["household_id","resolved_by"]
isOneToOne: false
      referencedRelation: "members"
      referencedColumns: ["household_id","id"]
    },{
      foreignKeyName: "swap_requests_sender_in_household"
      columns: ["household_id","sender_id"]
isOneToOne: false
      referencedRelation: "members"
      referencedColumns: ["household_id","id"]
    }
                  ]
                }
          }
          Views: {
            "ledger_entries": {
                  Row: {
                    "amount_minor": number,"creditor_id": string,"currency": string,"debtor_id": string,"disputed": boolean | null,"household_id": string,"occurred_on": string,"source": string | null,"source_id": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "expenses_currency_fkey"
      columns: ["currency"]
isOneToOne: false
      referencedRelation: "currencies"
      referencedColumns: ["code"]
    },{
      foreignKeyName: "expenses_household_id_fkey"
      columns: ["household_id"]
isOneToOne: false
      referencedRelation: "households"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "expenses_payer_fk"
      columns: ["household_id","creditor_id"]
isOneToOne: false
      referencedRelation: "members"
      referencedColumns: ["household_id","id"]
    }
                  ]
                }
          }
          Functions: {
"set_household_currency":
{ Args: { "p_actor": string,"p_currency": string }; Returns: undefined
                           },
"record_expense":
{ Args: { "p_actor": string,"p_amounts"?: (number)[],"p_category": string,"p_currency": string,"p_description": string,"p_participants": (string)[],"p_spent_on": string,"p_split": string,"p_today": string,"p_total": number }; Returns: Json
                           },
"edit_expense":
{ Args: { "p_actor": string,"p_amounts": (number)[],"p_category": string,"p_description": string,"p_expense": string,"p_participants": (string)[],"p_reason": string,"p_spent_on": string,"p_split": string,"p_today": string,"p_total": number,"p_version": number }; Returns: Json
                           },
"reverse_expense":
{ Args: { "p_actor": string,"p_expense": string,"p_reason": string,"p_version": number }; Returns: undefined
                           },
"respond_expense_proposal":
{ Args: { "p_accept": boolean,"p_actor": string,"p_proposal": string }; Returns: Json
                           },
"withdraw_expense_proposal":
{ Args: { "p_actor": string,"p_proposal": string }; Returns: undefined
                           },
"record_repayment":
{ Args: { "p_actor": string,"p_amount": number,"p_note"?: string | null,"p_recipient": string }; Returns: string
                           },
"repayment_simplification":
{ Args: { "p_household": string }; Returns: Json
                           },
"record_simplified_repayment":
{ Args: { "p_actor": string,"p_amount": number,"p_legs": Json,"p_recipient": string }; Returns: string
                           },
"confirm_simplified_repayment":
{ Args: { "p_actor": string,"p_repayment": string }; Returns: Json
                           },
"reject_simplified_repayment":
{ Args: { "p_actor": string,"p_reason"?: string | null,"p_repayment": string }; Returns: Json
                           },
"cancel_simplified_repayment":
{ Args: { "p_actor": string,"p_repayment": string }; Returns: Json
                           },
"confirm_repayment":
{ Args: { "p_actor": string,"p_repayment": string }; Returns: Json
                           },
"reject_repayment":
{ Args: { "p_actor": string,"p_reason"?: string | null,"p_repayment": string }; Returns: Json
                           },
"cancel_repayment":
{ Args: { "p_actor": string,"p_repayment": string }; Returns: Json
                           },
"remind_repayment":
{ Args: { "p_actor": string,"p_repayment": string }; Returns: Json
                           },
"open_dispute":
{ Args: { "p_actor": string,"p_expense": string,"p_reason": string }; Returns: string
                           },
"respond_dispute":
{ Args: { "p_actor": string,"p_dispute": string,"p_response": string }; Returns: undefined
                           },
"resolve_dispute":
{ Args: { "p_actor": string,"p_dispute": string }; Returns: Json
                           },
"withdraw_dispute":
{ Args: { "p_actor": string,"p_dispute": string }; Returns: Json
                           },
"reduce_expense":
{ Args: { "p_actor": string,"p_amounts": (number)[],"p_expense": string,"p_participants": (string)[],"p_reason": string,"p_version": number }; Returns: Json
                           },
"former_households":
{ Args: never; Returns: { id: string; name: string; currency: string; member_id: string; archived: boolean }[]
                           },
"former_household":
{ Args: { "p_household": string }; Returns: Json
                           },
"expense_disputed":
{ Args: { "p_expense": string }; Returns: boolean
                           },
            "accept_cover":
{ Args: { "p_actor": string,"p_request": string }; Returns: Json
                           },
"begin_pro_checkout":
{ Args: { "p_account": string,"p_actor": string,"p_order": string }; Returns: Json
                           },
"claim_pro_checks":
{ Args: { "p_household"?: string,"p_limit"?: number }; Returns: Json
                           },
"claim_pro_init":
{ Args: { "p_attempt": string }; Returns: Json
                           },
"claim_pro_webhook_events":
{ Args: { "p_limit"?: number }; Returns: Json
                           },
"finalize_pro_order":
{ Args: { "p_order": string }; Returns: Json
                           },
"finish_pro_webhook_event":
{ Args: { "p_event": string,"p_outcome": string }; Returns: undefined
                           },
"defer_pro_webhook_event":
{ Args: { "p_event": string,"p_outcome": string }; Returns: undefined
                           },
"record_pro_event":
{ Args: { "p_event": string }; Returns: undefined
                           },
"note_pro_check":
{ Args: { "p_attempt": string,"p_result": string }; Returns: undefined
                           },
"pro_purchase_metrics":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"record_pro_init":
{ Args: { "p_attempt": string,"p_checkout_url"?: string,"p_kind": string,"p_payment_id"?: string,"p_reason"?: string }; Returns: Json
                           },
"record_pro_observation":
{ Args: { "p_amount": number,"p_attempt": string,"p_currency": string,"p_payment_id": string,"p_provider_status": string,"p_reference"?: string,"p_status": string }; Returns: Json
                           },
"record_pro_webhook_event":
{ Args: { "p_dedupe_key": string,"p_delivery_id": string,"p_event_id": string,"p_payment_id_hint": string }; Returns: Json
                           },
"resolve_pro_issue":
{ Args: { "p_issue": string,"p_note": string,"p_operator": string,"p_resolution": string }; Returns: Json
                           },
"resolve_pro_review":
{ Args: { "p_actor": string,"p_amounts"?: (number)[],"p_order": string,"p_participants"?: (string)[],"p_split"?: string }; Returns: Json
                           },
"pro_purchase_status":
{ Args: { "p_household": string }; Returns: Json
                           },
"confirm_pro_purchase":
{ Args: { "p_actor": string,"p_amounts": (number)[],"p_household_agreed": boolean,"p_participants": (string)[],"p_roster_version": string,"p_split": string }; Returns: Json
                           },
"cancel_pro_order":
{ Args: { "p_actor": string,"p_order": string }; Returns: Json
                           },
"demo_checkout_status":
{ Args: { "p_household": string }; Returns: Json
                           },
"start_demo_checkout":
{ Args: { "p_actor": string,"p_amounts": (number)[],"p_household_agreed": boolean,"p_participants": (string)[],"p_roster_version": string,"p_split": string }; Returns: Json
                           },
"finish_demo_checkout":
{ Args: { "p_actor": string,"p_outcome": string,"p_practice": string,"p_today": string }; Returns: Json
                           },
"accept_invite":
{ Args: { "p_token": string }; Returns: string
                           },
"accept_swap":
{ Args: { "p_actor": string,"p_request": string }; Returns: Json
                           },
"create_schedule":
{ Args: { "p_actor": string,"p_effort": number,"p_interval_weeks"?: number,"p_members"?: string[] | null,"p_name": string,"p_notes"?: string | null,"p_room"?: string | null,"p_starts_on": string,"p_today": string,"p_weekdays"?: number[] | null }; Returns: string
                           },
"preview_schedule":
{ Args: { "p_count"?: number,"p_household": string,"p_interval_weeks": number,"p_members": string[] | null,"p_starts_on": string,"p_today": string,"p_weekdays": number[] | null }; Returns: Json
                           },
"schedule_previews":
{ Args: { "p_count"?: number,"p_household": string,"p_today": string }; Returns: Json
                           },
"stop_schedule":
{ Args: { "p_actor": string,"p_schedule": string }; Returns: undefined
                           },
"pause_schedule":
{ Args: { "p_actor": string,"p_schedule": string }; Returns: undefined
                           },
"resume_schedule":
{ Args: { "p_actor": string,"p_schedule": string,"p_today": string }; Returns: undefined
                           },
"skip_occurrence":
{ Args: { "p_actor": string,"p_cancel_request"?: string | null,"p_chore"?: string | null,"p_occurrence_on": string,"p_schedule": string,"p_today": string }; Returns: Json
                           },
"unskip_occurrence":
{ Args: { "p_actor": string,"p_occurrence_on": string,"p_schedule": string,"p_today": string }; Returns: undefined
                           },
"generate_schedule_chores":
{ Args: { "p_household": string,"p_today": string }; Returns: Json
                           },
"add_unavailability":
{ Args: { "p_actor": string,"p_ends_on": string,"p_starts_on": string,"p_today": string }; Returns: string
                           },
"remove_unavailability":
{ Args: { "p_actor": string,"p_unavailability": string }; Returns: undefined
                           },
"add_chore":
{ Args: { "p_actor": string,"p_assignee"?: string,"p_due_date": string,"p_effort": number,"p_name": string,"p_notes"?: string,"p_room"?: string,"p_today": string }; Returns: string
                           },
"assign_chore":
{ Args: { "p_actor": string,"p_assignee": string,"p_chore": string }; Returns: undefined
                           },
"can_act_as":
{ Args: { "p_member": string }; Returns: boolean
                           },
"can_see_household":
{ Args: { "p_household": string }; Returns: boolean
                           },
"cancel_cover":
{ Args: { "p_actor": string,"p_request": string }; Returns: undefined
                           },
"cancel_invite":
{ Args: { "p_actor": string,"p_invite": string }; Returns: undefined
                           },
"cancel_swap":
{ Args: { "p_actor": string,"p_request": string }; Returns: undefined
                           },
"cast_vote":
{ Args: { "p_actor": string,"p_proposal": string,"p_yes": boolean }; Returns: Json
                           },
"check_pro_access":
{ Args: { "p_actor": string }; Returns: Json
                           },
"close_expired_votes":
{ Args: { "p_actor": string }; Returns: undefined
                           },
"create_household":
{ Args: { "p_name": string }; Returns: string
                           } | { Args: { "p_name": string,"p_time_zone": string }; Returns: string
                           },
"create_invite":
{ Args: { "p_actor": string,"p_email": string }; Returns: Json
                           },
"create_my_demo":
{ Args: { "p_today": string }; Returns: string
                           },
"decline_cover":
{ Args: { "p_actor": string,"p_request": string }; Returns: undefined
                           },
"decline_swap":
{ Args: { "p_actor": string,"p_request": string }; Returns: undefined
                           },
"delete_chore":
{ Args: { "p_actor": string,"p_chore": string }; Returns: undefined
                           },
"edit_chore":
{ Args: { "p_actor": string,"p_chore": string,"p_due_date": string,"p_effort": number,"p_name": string,"p_notes": string,"p_room": string,"p_today": string }; Returns: undefined
                           },
"set_weekly_goal":
{ Args: { "p_actor": string,"p_reward": string | null,"p_target_percent": number,"p_today": string,"p_week_start": string }; Returns: Json
                           },
"stop_weekly_goal":
{ Args: { "p_actor": string,"p_today": string,"p_week_start": string }; Returns: undefined
                           },
"record_goal_reached":
{ Args: { "p_actor": string,"p_today": string }; Returns: Json
                           },
"claim_badge_moments":
{ Args: { "p_actor": string }; Returns: Json
                           },
"mark_celebration_seen":
{ Args: { "p_actor": string,"p_week_start": string }; Returns: undefined
                           },
"claim_goal_celebration":
{ Args: { "p_actor": string,"p_week_start": string }; Returns: boolean
                           },
"set_celebration_preferences":
{ Args: { "p_actor": string,"p_reduce_motion": boolean,"p_show_celebrations": boolean }; Returns: undefined
                           },
"weekly_goal_progress":
{ Args: { "p_household": string,"p_week_start": string }; Returns: Json
                           },
"household_pro_status":
{ Args: { "p_household": string }; Returns: Json
                           },
"household_today":
{ Args: { "p_at"?: string,"p_household": string }; Returns: string
                           },
"invite_preview":
{ Args: { "p_token": string }; Returns: Json
                           },
"leave_household":
{ Args: { "p_actor": string }; Returns: Json
                           },
"mark_notifications_read":
{ Args: { "p_ids"?: (number)[] }; Returns: undefined
                           },
"propose_archive":
{ Args: { "p_actor": string }; Returns: Json
                           },
"propose_removal":
{ Args: { "p_actor": string,"p_reason": string,"p_subject": string }; Returns: Json
                           },
"propose_time_zone":
{ Args: { "p_actor": string,"p_time_zone": string }; Returns: Json
                           },
"propose_restore":
{ Args: { "p_actor": string }; Returns: Json
                           },
"rename_household":
{ Args: { "p_actor": string,"p_name": string }; Returns: undefined
                           },
"request_cover":
{ Args: { "p_actor": string,"p_chore": string,"p_note"?: string,"p_recipient": string }; Returns: string
                           },
"request_swap":
{ Args: { "p_actor": string,"p_note"?: string,"p_offered_chore": string,"p_requested_chore": string }; Returns: string
                           },
"reset_demo":
{ Args: { "p_household": string,"p_today": string }; Returns: undefined
                           },
"restorable_households":
{ Args: never; Returns: { "archived_at": string,"id": string,"name": string }[]
                           },
"restore_chore":
{ Args: { "p_actor": string,"p_chore": string }; Returns: undefined
                           },
"restore_household":
{ Args: { "p_household": string }; Returns: string
                           },
"set_done":
{ Args: { "p_actor": string,"p_chore": string,"p_done": boolean }; Returns: undefined
                           },
"set_household_time_zone":
{ Args: { "p_actor": string,"p_time_zone": string }; Returns: undefined
                           },
"withdraw_proposal":
{ Args: { "p_actor": string,"p_proposal": string }; Returns: undefined
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            
          }
        }
} as const
