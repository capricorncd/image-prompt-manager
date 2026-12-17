export interface TransferResult {
  completed: string[];
  conflicts: string[];
  errors: { file: string; message: string }[];
}
