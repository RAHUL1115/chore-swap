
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
                    "assignee_id": string | null,"created_at": string,"deleted_at": string | null,"done": boolean,"due_date": string,"effort": number,"household_id": string,"id": string,"name": string,"notes": string | null,"room": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "assignee_id"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"done"?: boolean,"due_date": string,"effort": number,"household_id": string,"id"?: string,"name": string,"notes"?: string | null,"room"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "assignee_id"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"done"?: boolean,"due_date"?: string,"effort"?: number,"household_id"?: string,"id"?: string,"name"?: string,"notes"?: string | null,"room"?: string | null,"updated_at"?: string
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
                },"households": {
                  Row: {
                    "archived_at": string | null,"created_at": string,"id": string,"is_demo": boolean,"name": string,"owner": string | null,"restorer_id": string | null,"time_zone": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"created_at"?: string,"id"?: string,"is_demo"?: boolean,"name": string,"owner"?: string | null,"restorer_id"?: string | null,"time_zone"?: string | null
                  }
                  Update: {
                    "archived_at"?: string | null,"created_at"?: string,"id"?: string,"is_demo"?: boolean,"name"?: string,"owner"?: string | null,"restorer_id"?: string | null,"time_zone"?: string | null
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
            [_ in never]: never
          }
          Functions: {
            "accept_cover":
{ Args: { "p_actor": string,"p_request": string }; Returns: Json
                           },
"accept_invite":
{ Args: { "p_token": string }; Returns: string
                           },
"accept_swap":
{ Args: { "p_actor": string,"p_request": string }; Returns: Json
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
"close_expired_votes":
{ Args: { "p_actor": string }; Returns: undefined
                           },
"create_household":
{ Args: { "p_name": string }; Returns: string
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
