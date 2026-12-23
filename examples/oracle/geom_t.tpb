CREATE OR REPLACE TYPE BODY geom_t AS
  CONSTRUCTOR FUNCTION geom_t(p_x NUMBER, p_y NUMBER) RETURN SELF AS RESULT IS
  BEGIN
    SELF.x := p_x;
    SELF.y := p_y;
    RETURN;
  END;

  MEMBER FUNCTION length RETURN NUMBER IS
  BEGIN
    RETURN SQRT(SELF.x * SELF.x + SELF.y * SELF.y);
  END;

  MEMBER PROCEDURE scale(p_factor NUMBER) IS
  BEGIN
    SELF.x := SELF.x * p_factor;
    SELF.y := SELF.y * p_factor;
  END;

  STATIC FUNCTION origin RETURN geom_t IS
  BEGIN
    RETURN geom_t(0, 0);
  END;

  MAP MEMBER FUNCTION sort_key RETURN NUMBER IS
  BEGIN
    RETURN SELF.length;
  END;

  ORDER MEMBER FUNCTION compare(p_other geom_t) RETURN NUMBER IS
  BEGIN
    IF SELF.length = p_other.length THEN
      RETURN 0;
    ELSIF SELF.length > p_other.length THEN
      RETURN 1;
    END IF;
    RETURN -1;
  END;
END;
/
