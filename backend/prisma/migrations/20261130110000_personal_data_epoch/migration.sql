CREATE TABLE system.personal_data_epoch (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  epoch integer NOT NULL DEFAULT 0 CHECK (epoch >= 0)
);
INSERT INTO system.personal_data_epoch DEFAULT VALUES;

-- This share lock is retained until the caller's writes commit or roll back.
CREATE FUNCTION system.assert_personal_data_epoch(expected integer) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE observed integer;
BEGIN
  SELECT epoch INTO STRICT observed FROM system.personal_data_epoch WHERE singleton FOR SHARE;
  IF observed <> expected THEN
    RAISE EXCEPTION 'Personal data changed during this operation' USING ERRCODE = 'AU001';
  END IF;
  RETURN observed;
END;
$$;
