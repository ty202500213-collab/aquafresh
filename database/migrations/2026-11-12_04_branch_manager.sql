-- Revision: Branch Admin + Cashier become one role, "Branch Manager".
-- Everyone who was a branch admin or a cashier keeps their login and becomes a Branch Manager of the same branch.
--   C:\xampp\mysql\bin\mysql.exe -uroot water_station < database\migrations\2026-11-12_04_branch_manager.sql

ALTER TABLE staff_assignments
  MODIFY role ENUM('owner','branch_admin','cashier','branch_manager','driver','helper') NOT NULL;

-- Someone who was both admin and cashier at the same branch would end up with two identical rows; keep one.
DELETE c FROM staff_assignments c
  JOIN staff_assignments a ON a.user_id = c.user_id AND a.branch_id <=> c.branch_id AND a.role = 'branch_admin'
 WHERE c.role = 'cashier';

UPDATE staff_assignments SET role = 'branch_manager' WHERE role IN ('branch_admin','cashier');

ALTER TABLE staff_assignments
  MODIFY role ENUM('owner','branch_manager','driver','helper') NOT NULL;

SELECT sa.user_id, u.full_name, sa.branch_id, sa.role FROM staff_assignments sa JOIN users u ON u.id = sa.user_id ORDER BY sa.branch_id, sa.role;
