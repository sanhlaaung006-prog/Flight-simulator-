//! Minimal, dependency-free math for the engine.
//! Convention: metres, Y-up, right-handed world. F32 everywhere.

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Vec3 {
    pub x: f32,
    pub y: f32,
    pub z: f32,
}

impl Vec3 {
    pub const ZERO: Vec3 = Vec3 { x: 0.0, y: 0.0, z: 0.0 };

    #[inline]
    pub const fn new(x: f32, y: f32, z: f32) -> Self { Self { x, y, z } }

    #[inline]
    pub fn dot(self, o: Vec3) -> f32 { self.x * o.x + self.y * o.y + self.z * o.z }

    #[inline]
    pub fn cross(self, o: Vec3) -> Vec3 {
        Vec3::new(
            self.y * o.z - self.z * o.y,
            self.z * o.x - self.x * o.z,
            self.x * o.y - self.y * o.x,
        )
    }

    #[inline]
    pub fn len(self) -> f32 { self.dot(self).sqrt() }

    #[inline]
    pub fn len_sq(self) -> f32 { self.dot(self) }

    #[inline]
    pub fn normalize(self) -> Vec3 {
        let l = self.len();
        if l < 1.0e-6 { Vec3::ZERO } else { Vec3::new(self.x / l, self.y / l, self.z / l) }
    }

    #[inline]
    pub fn horizontal_len(self) -> f32 { (self.x * self.x + self.z * self.z).sqrt() }

    #[inline]
    pub fn lerp(self, o: Vec3, t: f32) -> Vec3 {
        Vec3::new(
            self.x + (o.x - self.x) * t,
            self.y + (o.y - self.y) * t,
            self.z + (o.z - self.z) * t,
        )
    }
}

impl core::ops::Add for Vec3 {
    type Output = Vec3;
    #[inline]
    fn add(self, o: Vec3) -> Vec3 { Vec3::new(self.x + o.x, self.y + o.y, self.z + o.z) }
}
impl core::ops::Sub for Vec3 {
    type Output = Vec3;
    #[inline]
    fn sub(self, o: Vec3) -> Vec3 { Vec3::new(self.x - o.x, self.y - o.y, self.z - o.z) }
}
impl core::ops::Neg for Vec3 {
    type Output = Vec3;
    #[inline]
    fn neg(self) -> Vec3 { Vec3::new(-self.x, -self.y, -self.z) }
}
impl core::ops::Mul<f32> for Vec3 {
    type Output = Vec3;
    #[inline]
    fn mul(self, s: f32) -> Vec3 { Vec3::new(self.x * s, self.y * s, self.z * s) }
}
impl core::ops::Div<f32> for Vec3 {
    type Output = Vec3;
    #[inline]
    fn div(self, s: f32) -> Vec3 { Vec3::new(self.x / s, self.y / s, self.z / s) }
}

/// Column-major 4x4 matrix.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Mat4(pub [f32; 16]);

impl Mat4 {
    pub const IDENTITY: Mat4 = Mat4([
        1.0, 0.0, 0.0, 0.0,
        0.0, 1.0, 0.0, 0.0,
        0.0, 0.0, 1.0, 0.0,
        0.0, 0.0, 0.0, 1.0,
    ]);

    #[inline]
    pub fn from_translation_rotation(eye: Vec3, right: Vec3, up: Vec3, fwd: Vec3) -> Mat4 {
        // View matrix: world -> camera (camera looks down -Z).
        Mat4([
            right.x, up.x, -fwd.x, 0.0,
            right.y, up.y, -fwd.y, 0.0,
            right.z, up.z, -fwd.z, 0.0,
            -right.dot(eye), -up.dot(eye), fwd.dot(eye), 1.0,
        ])
    }

    pub fn perspective(fovy_radians: f32, aspect: f32, near: f32, far: f32) -> Mat4 {
        let f = 1.0 / (fovy_radians * 0.5).tan();
        let nf = 1.0 / (near - far);
        Mat4([
            f / aspect, 0.0, 0.0, 0.0,
            0.0, f, 0.0, 0.0,
            0.0, 0.0, (far + near) * nf, -1.0,
            0.0, 0.0, 2.0 * far * near * nf, 0.0,
        ])
    }

    /// Transform a point (implicit w=1).
    #[inline]
    pub fn transform_point(&self, p: Vec3) -> Vec3 {
        let m = &self.0;
        let x = m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12];
        let y = m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13];
        let z = m[2] * p.x + m[6] * p.y + m[10] * p.z + m[14];
        let w = m[3] * p.x + m[7] * p.y + m[11] * p.z + m[15];
        if w.abs() < 1.0e-8 { Vec3::ZERO } else { Vec3::new(x / w, y / w, z / w) }
    }

    /// Multiply two matrices: self * rhs.
    pub fn mul(&self, rhs: &Mat4) -> Mat4 {
        let (a, b) = (&self.0, &rhs.0);
        let mut out = [0.0f32; 16];
        for col in 0..4 {
            for row in 0..4 {
                let mut acc = 0.0;
                for k in 0..4 {
                    acc += a[k * 4 + row] * b[col * 4 + k];
                }
                out[col * 4 + row] = acc;
            }
        }
        Mat4(out)
    }
}

/// Project a world point to clip space, then return (ndc_x, ndc_y, ndc_z).
/// Returns None when the point is behind the camera (w <= 0).
pub fn clip_space(view: &Mat4, proj: &Mat4, p: Vec3) -> Option<[f32; 3]> {
    let m = &proj.mul(view).0;
    let x = m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12];
    let y = m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13];
    let z = m[2] * p.x + m[6] * p.y + m[10] * p.z + m[14];
    let w = m[3] * p.x + m[7] * p.y + m[11] * p.z + m[15];
    if w <= 1.0e-6 { return None; }
    Some([x / w, y / w, z / w])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vec_math_basics() {
        let a = Vec3::new(1.0, 0.0, 0.0);
        let b = Vec3::new(0.0, 1.0, 0.0);
        assert_eq!(a.cross(b), Vec3::new(0.0, 0.0, 1.0));
        assert_eq!(Vec3::new(3.0, 4.0, 0.0).len(), 5.0);
        assert_eq!(Vec3::ZERO.normalize(), Vec3::ZERO);
    }

    #[test]
    fn view_matrix_looks_down_neg_z() {
        let eye = Vec3::new(0.0, 0.0, 5.0);
        let fwd = Vec3::new(0.0, 0.0, -1.0);
        let right = Vec3::new(1.0, 0.0, 0.0);
        let up = Vec3::new(0.0, 1.0, 0.0);
        let view = Mat4::from_translation_rotation(eye, right, up, fwd);
        let origin_in_view = view.transform_point(Vec3::ZERO);
        assert!((origin_in_view.y).abs() < 1.0e-5);
        assert!((origin_in_view.x).abs() < 1.0e-5);
        assert!(origin_in_view.z < 0.0, "point ahead of camera must be at -Z in view space");
    }

    #[test]
    fn perspective_projects_center_to_origin() {
        let proj = Mat4::perspective(70.0f32.to_radians(), 16.0 / 9.0, 0.1, 1000.0);
        let p = proj.transform_point(Vec3::new(0.0, 0.0, -10.0));
        assert!(p.x.abs() < 1.0e-5 && p.y.abs() < 1.0e-5);
        // OpenGL NDC depth runs -1 (near) .. +1 (far); mid-range point stays inside.
        assert!(p.z > 0.0 && p.z < 1.0, "ndc depth must stay inside clip range, got {}", p.z);
    }

    #[test]
    fn clip_space_rejects_points_behind() {
        let view = Mat4::IDENTITY;
        let proj = Mat4::perspective(1.0, 1.0, 0.1, 10.0);
        // In view space with identity view, "ahead" is -Z. +Z is behind.
        assert!(clip_space(&view, &proj, Vec3::new(0.0, 0.0, 5.0)).is_none());
        assert!(clip_space(&view, &proj, Vec3::new(0.0, 0.0, -5.0)).is_some());
    }
}
